/**
 * gridpulse/worker/index.js
 * Live Cloudflare Worker API for reproducible public climate & grid carbon-intensity data.
 */

const RENEWABLE_FUELS = new Set(["wind", "solar", "hydro", "biomass"]);
const ZERO_CARBON_FUELS = new Set(["wind", "solar", "hydro", "nuclear"]);

async function sha256Hex(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function verifyGenerationMixSum(mix, tolerance = 1.5) {
  if (!Array.isArray(mix) || mix.length === 0) {
    return { valid: false, total_perc: 0, reason: "empty_or_invalid_mix" };
  }
  const total = mix.reduce((acc, item) => acc + (Number(item?.perc) || 0), 0);
  const rounded = Math.round(total * 100) / 100;
  const valid = Math.abs(rounded - 100) <= tolerance;
  return {
    valid,
    total_perc: rounded,
    reason: valid ? "ok" : `sum_${rounded}_outside_100_plus_minus_${tolerance}`,
  };
}

function computeGenerationShares(mix) {
  let renewable = 0;
  let zeroCarbon = 0;
  const byFuel = {};
  for (const item of mix || []) {
    const fuel = String(item?.fuel || "").toLowerCase();
    const perc = Number(item?.perc) || 0;
    byFuel[fuel] = perc;
    if (RENEWABLE_FUELS.has(fuel)) renewable += perc;
    if (ZERO_CARBON_FUELS.has(fuel)) zeroCarbon += perc;
  }
  return {
    renewable_perc: Math.round(renewable * 100) / 100,
    zero_carbon_perc: Math.round(zeroCarbon * 100) / 100,
    by_fuel: byFuel,
  };
}

function jsonResponse(data, status = 200, cacheSeconds = 300) {
  const cacheControl = status >= 400 ? "no-store" : `public, max-age=${cacheSeconds}`;
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": cacheControl,
    },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
        },
      });
    }

    if (request.method !== "GET") {
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Allow": "GET, OPTIONS",
          "Cache-Control": "no-store",
        },
      });
    }

    if (path === "/" || path === "/api/health") {
      return jsonResponse({
        ok: true,
        service: "gridpulse",
        version: "1.0.0",
        description: "Reproducible public climate & grid carbon-intensity API with SHA-256 provenance.",
        endpoints: [
          "/api/health",
          "/api/uk-grid",
          "/api/renewables?countries=US;GB;DE",
        ],
        sources: [
          "https://api.carbonintensity.org.uk/",
          "https://api.open-meteo.com/",
          "https://api.worldbank.org/v2/",
        ],
      }, 200, 60);
    }

    if (path === "/api/uk-grid") {
      try {
        const [intRes, genRes, wxRes] = await Promise.all([
          fetch("https://api.carbonintensity.org.uk/intensity"),
          fetch("https://api.carbonintensity.org.uk/generation"),
          fetch(
            "https://api.open-meteo.com/v1/forecast?latitude=51.5074&longitude=-0.1278&current=temperature_2m,wind_speed_10m,shortwave_radiation&timezone=UTC"
          ),
        ]);
        if (!intRes.ok || !genRes.ok) {
          return jsonResponse({ ok: false, error: "Upstream UK Grid API error" }, 502, 10);
        }
        const [intensityRaw, generationRaw, weatherRaw] = await Promise.all([
          intRes.json(),
          genRes.json(),
          wxRes.ok ? wxRes.json() : Promise.resolve(null),
        ]);

        const intensityEntry = intensityRaw?.data?.[0];
        const genData = generationRaw?.data;
        const mixCheck = verifyGenerationMixSum(genData?.generationmix);
        const shares = computeGenerationShares(genData?.generationmix);
        const weatherCurrent = weatherRaw?.current || null;

        const core = {
          schema_version: "1.0.0",
          region: "GB",
          window: {
            from: intensityEntry?.from || genData?.from || null,
            to: intensityEntry?.to || genData?.to || null,
          },
          carbon_intensity_gco2_kwh: {
            actual: intensityEntry?.intensity?.actual ?? null,
            forecast: intensityEntry?.intensity?.forecast ?? null,
            index: intensityEntry?.intensity?.index ?? "unknown",
          },
          generation: {
            ...shares,
            verification: mixCheck,
          },
          weather_london: weatherCurrent
            ? {
                time: weatherCurrent.time ?? null,
                temperature_c: weatherCurrent.temperature_2m ?? null,
                wind_speed_kmh: weatherCurrent.wind_speed_10m ?? null,
                shortwave_radiation_wm2: weatherCurrent.shortwave_radiation ?? null,
              }
            : null,
        };

        const sha256 = await sha256Hex(core);
        return jsonResponse({
          ...core,
          provenance: {
            fetched_at: new Date().toISOString(),
            sha256,
            sources: [
              "https://api.carbonintensity.org.uk/intensity",
              "https://api.carbonintensity.org.uk/generation",
              ...(weatherCurrent ? ["https://api.open-meteo.com/v1/forecast"] : []),
            ],
          },
        });
      } catch {
        return jsonResponse({ ok: false, error: "Internal server error" }, 500, 0);
      }
    }

    if (path === "/api/renewables") {
      try {
        const countries = url.searchParams.get("countries") || "US;GB;DE";
        if (!/^[A-Za-z]{2,3}(;[A-Za-z]{2,3})*$/.test(countries)) {
          return jsonResponse({ ok: false, error: "Invalid countries parameter; expected semicolon-separated ISO codes (e.g. US;GB;DE)" }, 400, 0);
        }
        const wbUrl = `https://api.worldbank.org/v2/country/${encodeURIComponent(
          countries
        )}/indicator/EG.FEC.RNEW.ZS?format=json&per_page=30&mrv=5`;
        const wbRes = await fetch(wbUrl);
        if (!wbRes.ok) {
          return jsonResponse({ ok: false, error: "Upstream World Bank API error" }, 502, 0);
        }
        const raw = await wbRes.json();
        if (!Array.isArray(raw) || raw.length < 2 || !Array.isArray(raw[1])) {
          return jsonResponse({ ok: false, error: "No valid World Bank records found for requested countries" }, 404, 0);
        }
        const meta = raw?.[0] || {};
        const rows = (raw?.[1] || [])
          .filter((r) => r && r.value !== null && r.value !== undefined)
          .map((r) => ({
            country_iso3: r.countryiso3code || r.country?.id || "UNK",
            country_name: r.country?.value || "Unknown",
            year: Number(r.date),
            renewable_energy_perc: Number(r.value),
          }))
          .sort((a, b) => a.country_iso3.localeCompare(b.country_iso3) || b.year - a.year);

        const core = {
          schema_version: "1.0.0",
          indicator: "EG.FEC.RNEW.ZS",
          indicator_name: "Renewable energy consumption (% of total final energy consumption)",
          last_updated: meta.lastupdated || null,
          count: rows.length,
          records: rows,
        };
        const sha256 = await sha256Hex(core);
        return jsonResponse(
          {
            ...core,
            provenance: {
              fetched_at: new Date().toISOString(),
              sha256,
              sources: ["https://api.worldbank.org/v2/"],
            },
          },
          200,
          3600
        );
      } catch {
        return jsonResponse({ ok: false, error: "Internal server error" }, 500, 0);
      }
    }

    return jsonResponse({ ok: false, error: "Not found", endpoints: ["/api/health", "/api/uk-grid", "/api/renewables"] }, 404, 60);
  },
};

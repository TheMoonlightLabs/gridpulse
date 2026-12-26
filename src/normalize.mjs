/**
 * gridpulse/src/normalize.mjs
 * Pure ESM normalization & cross-verification for public climate & grid energy datasets.
 * Works in both Node.js 22+ and Cloudflare Workers (Web Crypto API).
 */

const RENEWABLE_FUELS = new Set(["wind", "solar", "hydro", "biomass"]);
const ZERO_CARBON_FUELS = new Set(["wind", "solar", "hydro", "nuclear"]);

/**
 * Compute deterministic SHA-256 hex digest using Web Crypto API.
 * @param {unknown} payload
 * @returns {Promise<string>}
 */
export async function sha256Hex(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Cross-verify that UK generation mix percentages sum to ~100%.
 * @param {Array<{fuel: string, perc: number}>} mix
 * @param {number} [tolerance=1.5]
 */
export function verifyGenerationMixSum(mix, tolerance = 1.5) {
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

/**
 * Compute renewable and zero-carbon shares from generation mix.
 * @param {Array<{fuel: string, perc: number}>} mix
 */
export function computeGenerationShares(mix) {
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

/**
 * Normalize UK Carbon Intensity + Generation Mix + Open-Meteo weather into a provenance-stamped record.
 */
export async function normalizeUkGridSnapshot({
  intensityRaw,
  generationRaw,
  weatherRaw,
  fetchedAt = new Date().toISOString(),
}) {
  const intensityEntry = intensityRaw?.data?.[0];
  if (!intensityEntry?.intensity) {
    throw new Error("Invalid UK Carbon Intensity payload: missing data[0].intensity");
  }

  const genData = generationRaw?.data;
  if (!Array.isArray(genData?.generationmix)) {
    throw new Error("Invalid UK Generation Mix payload: missing data.generationmix");
  }

  const mixCheck = verifyGenerationMixSum(genData.generationmix);
  const shares = computeGenerationShares(genData.generationmix);

  const weatherCurrent = weatherRaw?.current || null;
  const core = {
    schema_version: "1.0.0",
    region: "GB",
    window: {
      from: intensityEntry.from || genData.from || null,
      to: intensityEntry.to || genData.to || null,
    },
    carbon_intensity_gco2_kwh: {
      actual: intensityEntry.intensity.actual ?? null,
      forecast: intensityEntry.intensity.forecast ?? null,
      index: intensityEntry.intensity.index ?? "unknown",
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

  const contentHash = await sha256Hex(core);

  return {
    ...core,
    provenance: {
      fetched_at: fetchedAt,
      sha256: contentHash,
      sources: [
        "https://api.carbonintensity.org.uk/intensity",
        "https://api.carbonintensity.org.uk/generation",
        ...(weatherCurrent ? ["https://api.open-meteo.com/v1/forecast"] : []),
      ],
    },
  };
}

/**
 * Normalize World Bank renewable energy % (EG.FEC.RNEW.ZS) response.
 */
export async function normalizeWorldBankRenewables(raw, fetchedAt = new Date().toISOString()) {
  if (!Array.isArray(raw) || raw.length < 2 || !Array.isArray(raw[1])) {
    throw new Error("Invalid World Bank API v2 payload");
  }

  const meta = raw[0] || {};
  const rows = raw[1]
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

  const contentHash = await sha256Hex(core);
  return {
    ...core,
    provenance: {
      fetched_at: fetchedAt,
      sha256: contentHash,
      sources: ["https://api.worldbank.org/v2/"],
    },
  };
}

#!/usr/bin/env node
/**
 * gridpulse/src/cli.mjs
 * CLI for fetching, cross-verifying, and publishing structured climate & grid energy snapshots.
 */
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { normalizeUkGridSnapshot, normalizeWorldBankRenewables } from "./normalize.mjs";

const UK_INTENSITY_URL = "https://api.carbonintensity.org.uk/intensity";
const UK_GENERATION_URL = "https://api.carbonintensity.org.uk/generation";
const OPEN_METEO_LONDON_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=51.5074&longitude=-0.1278&current=temperature_2m,wind_speed_10m,shortwave_radiation&timezone=UTC";

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

async function runSnapshot(outPath) {
  const [intensityRaw, generationRaw, weatherRaw] = await Promise.all([
    fetchJson(UK_INTENSITY_URL),
    fetchJson(UK_GENERATION_URL),
    fetchJson(OPEN_METEO_LONDON_URL),
  ]);

  const snapshot = await normalizeUkGridSnapshot({
    intensityRaw,
    generationRaw,
    weatherRaw,
  });

  const json = JSON.stringify(snapshot, null, 2);
  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, json + "\n", "utf8");
    console.error(`Wrote verified UK grid snapshot (${snapshot.provenance.sha256.slice(0, 12)}) to ${outPath}`);
  } else {
    console.log(json);
  }
}

async function runRenewables(countries = "US;GB;DE", outPath) {
  const url = `https://api.worldbank.org/v2/country/${encodeURIComponent(
    countries
  )}/indicator/EG.FEC.RNEW.ZS?format=json&per_page=30&mrv=5`;
  const raw = await fetchJson(url);
  const normalized = await normalizeWorldBankRenewables(raw);
  const json = JSON.stringify(normalized, null, 2);
  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, json + "\n", "utf8");
    console.error(`Wrote ${normalized.count} World Bank records to ${outPath}`);
  } else {
    console.log(json);
  }
}

const args = process.argv.slice(2);
const cmd = args[0] || "help";
const outIdx = args.indexOf("--out");
const outPath = outIdx !== -1 ? args[outIdx + 1] : null;

if (cmd === "snapshot") {
  await runSnapshot(outPath);
} else if (cmd === "renewables") {
  const cIdx = args.indexOf("--countries");
  const countries = cIdx !== -1 ? args[cIdx + 1] : "US;GB;DE";
  await runRenewables(countries, outPath);
} else {
  console.log(`gridpulse CLI v1.0.0
Usage:
  node src/cli.mjs snapshot [--out data/uk-grid.json]
  node src/cli.mjs renewables [--countries US;GB;DE] [--out data/renewables.json]
`);
}

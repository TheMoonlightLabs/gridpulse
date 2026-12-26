import test from "node:test";
import assert from "node:assert/strict";
import {
  sha256Hex,
  verifyGenerationMixSum,
  computeGenerationShares,
  normalizeUkGridSnapshot,
  normalizeWorldBankRenewables,
} from "../src/normalize.mjs";

const SAMPLE_INTENSITY = {
  data: [
    {
      from: "2026-12-26T12:00Z",
      to: "2026-12-26T12:30Z",
      intensity: { forecast: 35, actual: 42, index: "low" },
    },
  ],
};

const SAMPLE_GENERATION = {
  data: {
    from: "2026-12-26T12:00Z",
    to: "2026-12-26T12:30Z",
    generationmix: [
      { fuel: "biomass", perc: 0 },
      { fuel: "coal", perc: 0 },
      { fuel: "imports", perc: 0.5 },
      { fuel: "gas", perc: 8.4 },
      { fuel: "nuclear", perc: 16.9 },
      { fuel: "other", perc: 0 },
      { fuel: "hydro", perc: 0 },
      { fuel: "solar", perc: 4.5 },
      { fuel: "wind", perc: 69.7 },
    ],
  },
};

const SAMPLE_WEATHER = {
  current: {
    time: "2026-12-26T12:30",
    temperature_2m: 12.7,
    wind_speed_10m: 22.7,
    shortwave_radiation: 91.0,
  },
};

test("verifyGenerationMixSum validates ~100% sum", () => {
  const res = verifyGenerationMixSum(SAMPLE_GENERATION.data.generationmix);
  assert.equal(res.valid, true);
  assert.equal(res.total_perc, 100);
  assert.equal(res.reason, "ok");

  const bad = verifyGenerationMixSum([{ fuel: "wind", perc: 50 }]);
  assert.equal(bad.valid, false);
  assert.equal(bad.total_perc, 50);
});

test("computeGenerationShares calculates renewable and zero-carbon shares", () => {
  const shares = computeGenerationShares(SAMPLE_GENERATION.data.generationmix);
  assert.equal(shares.renewable_perc, 74.2); // wind 69.7 + solar 4.5
  assert.equal(shares.zero_carbon_perc, 91.1); // + nuclear 16.9
  assert.equal(shares.by_fuel.gas, 8.4);
});

test("normalizeUkGridSnapshot produces deterministic sha256 provenance", async () => {
  const snap1 = await normalizeUkGridSnapshot({
    intensityRaw: SAMPLE_INTENSITY,
    generationRaw: SAMPLE_GENERATION,
    weatherRaw: SAMPLE_WEATHER,
    fetchedAt: "2026-12-26T12:30:00.000Z",
  });
  const snap2 = await normalizeUkGridSnapshot({
    intensityRaw: SAMPLE_INTENSITY,
    generationRaw: SAMPLE_GENERATION,
    weatherRaw: SAMPLE_WEATHER,
    fetchedAt: "2026-12-26T12:31:00.000Z",
  });

  assert.equal(snap1.region, "GB");
  assert.equal(snap1.carbon_intensity_gco2_kwh.actual, 42);
  assert.equal(snap1.generation.verification.valid, true);
  assert.equal(snap1.weather_london.wind_speed_kmh, 22.7);
  assert.match(snap1.provenance.sha256, /^[a-f0-9]{64}$/);
  assert.equal(snap1.provenance.sha256, snap2.provenance.sha256);
});

test("normalizeWorldBankRenewables sorts and filters null values", async () => {
  const raw = [
    { lastupdated: "2026-12-16" },
    [
      { country: { id: "US", value: "United States" }, countryiso3code: "USA", date: "2021", value: 10.9 },
      { country: { id: "GB", value: "United Kingdom" }, countryiso3code: "GBR", date: "2022", value: null },
      { country: { id: "GB", value: "United Kingdom" }, countryiso3code: "GBR", date: "2021", value: 12.2 },
    ],
  ];
  const res = await normalizeWorldBankRenewables(raw, "2026-12-26T12:30:00.000Z");
  assert.equal(res.count, 2);
  assert.equal(res.records[0].country_iso3, "GBR");
  assert.equal(res.records[1].country_iso3, "USA");
  assert.match(res.provenance.sha256, /^[a-f0-9]{64}$/);
});

test("sha256Hex is deterministic", async () => {
  const a = await sha256Hex({ hello: "world" });
  const b = await sha256Hex({ hello: "world" });
  assert.equal(a, b);
  assert.equal(a.length, 64);
});

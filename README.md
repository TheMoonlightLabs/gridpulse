# gridpulse

Reproducible public climate, grid carbon-intensity, and renewable energy ETL, normalizer, CLI, and Cloudflare Worker API.

## Data Sources
- **UK National Grid ESO Carbon Intensity API** (`api.carbonintensity.org.uk`) — Half-hourly carbon intensity (`gCO2/kWh`) and generation fuel mix.
- **Open-Meteo** (`api.open-meteo.com`) — Real-time temperature, 10m wind speed, and shortwave solar radiation.
- **World Bank Open Data API v2** (`api.worldbank.org/v2`) — Renewable energy consumption (`EG.FEC.RNEW.ZS`, % of total final energy).

## Verification & Provenance
- Cross-verifies that UK generation fuel percentages sum to `100% ± 1.5%`.
- Computes deterministic `SHA-256` content hashes over normalized core payloads.
- Zero external npm dependencies; runs on Node.js 22+ and Cloudflare Workers.

## Install
```bash
npm install -g gridpulse
# or run from source with Node 20+
node src/cli.mjs snapshot
```

## Usage
```bash
# Run unit tests
npm test

# Fetch & verify live UK grid + weather snapshot
node src/cli.mjs snapshot --out data/uk-grid.json

# Fetch & verify World Bank renewable energy %
node src/cli.mjs renewables --countries US;GB;DE --out data/renewables.json
```

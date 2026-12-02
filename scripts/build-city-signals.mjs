#!/usr/bin/env node
/**
 * Regenerates the city-wide signal inventory used by the digital twin.
 *
 *   pnpm build:signals
 *
 * Pulls every `highway=traffic_signals` node inside the Bengaluru bounding box
 * from OpenStreetMap (Overpass) and writes a compact, licensed dataset:
 *
 *   lib/twin/bengaluru-signals.json
 *
 * Data © OpenStreetMap contributors, ODbL 1.0. Re-run this whenever you want a
 * fresher inventory; the app itself never calls Overpass at runtime.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT = path.join(ROOT, 'lib', 'twin', 'bengaluru-signals.json')
const ENDPOINT = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter'
const BBOX = process.env.TWIN_BBOX ?? '12.83,77.45,13.13,77.80'
const [MIN_LAT, MIN_LON, MAX_LAT, MAX_LON] = BBOX.split(',').map(Number)
const QUERY = `[out:json][timeout:120];node["highway"="traffic_signals"](${BBOX});out body;`

if (![MIN_LAT, MIN_LON, MAX_LAT, MAX_LON].every(Number.isFinite)) {
  console.error(`Invalid TWIN_BBOX "${BBOX}". Expected "minLat,minLon,maxLat,maxLon".`)
  process.exit(1)
}

async function fetchSignals(attempt = 1) {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'UrbanFlowAI/1.0 (city mobility dashboard; signal inventory build)',
      },
      body: `data=${encodeURIComponent(QUERY)}`,
    })
    if (!response.ok) throw new Error(`Overpass responded ${response.status}`)
    const payload = await response.json()
    return payload
  } catch (error) {
    if (attempt >= 4) throw error
    const waitMs = 2000 * 2 ** (attempt - 1)
    console.warn(`Overpass attempt ${attempt} failed (${error.message}). Retrying in ${waitMs} ms…`)
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    return fetchSignals(attempt + 1)
  }
}

const payload = await fetchSignals()
const nodes = (payload.elements ?? []).filter(
  (element) => element.type === 'node' && Number.isFinite(element.lat) && Number.isFinite(element.lon),
)
if (nodes.length === 0) {
  console.error('No traffic-signal nodes returned. Nothing was written.')
  process.exit(1)
}

const signals = nodes
  .map((node) => [Number(node.lat.toFixed(5)), Number(node.lon.toFixed(5))])
  .sort((a, b) => a[0] - b[0] || a[1] - b[1])

const dataset = {
  meta: {
    source: 'OpenStreetMap via Overpass API',
    license: 'ODbL 1.0',
    licenseUrl: 'https://www.openstreetmap.org/copyright',
    query: QUERY,
    bbox: [MIN_LAT, MIN_LON, MAX_LAT, MAX_LON],
    timestamp: payload.osm3s?.timestamp_osm_base ?? null,
    count: signals.length,
    generatedAt: new Date().toISOString(),
  },
  signals,
}

await mkdir(path.dirname(OUTPUT), { recursive: true })
await writeFile(OUTPUT, JSON.stringify(dataset))
console.log(
  `Wrote ${signals.length} signals (${(JSON.stringify(dataset).length / 1024).toFixed(0)} KB) to ${path.relative(ROOT, OUTPUT)}`,
)

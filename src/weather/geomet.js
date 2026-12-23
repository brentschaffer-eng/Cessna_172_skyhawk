/**
 * Live weather from Environment and Climate Change Canada's MSC GeoMet service, which is free,
 * needs no key and allows browser requests. It answers one layer at a time.
 */
import { buildWeather, parseObservation } from './conditions.js'

const ENDPOINT = 'https://geo.weather.gc.ca/geomet'
const PROFILE_HPA = [950, 900, 850, 800, 750, 700, 600, 500]
const NEARBY_NM = 25
const STALE_MS = 3 * 3600 * 1000
const TIMEOUT_MS = 20000
const DEG = Math.PI / 180

async function query(layer, { lat, lon }, halfWidthDeg, signal) {
  const lonHalf = halfWidthDeg / Math.cos(lat * DEG)
  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.3.0',
    request: 'GetFeatureInfo',
    layers: layer,
    query_layers: layer,
    crs: 'EPSG:4326',
    bbox: [lat - halfWidthDeg, lon - lonHalf, lat + halfWidthDeg, lon + lonHalf].map((v) => v.toFixed(4)).join(','),
    // A coarse grid makes the "clicked" point wide enough to find every station in the box.
    width: '10',
    height: '10',
    i: '5',
    j: '5',
    feature_count: '100',
    info_format: 'application/json',
  })
  const response = await fetch(`${ENDPOINT}?${params}`, { signal })
  if (!response.ok) throw new Error(`GeoMet answered ${response.status} for ${layer}`)
  return (await response.json()).features ?? []
}

/** A model value at a point, or null: one missing level should not cost the whole report. */
async function modelValue(layer, position, signal) {
  try {
    const [feature] = await query(layer, position, 0.02, signal)
    const value = Number(feature?.properties.value ?? NaN)
    return Number.isFinite(value) ? value : null
  } catch (error) {
    if (signal.aborted) throw error
    return null
  }
}

/** The closest fresh report, preferring stations that also describe the sky. */
export function pickStation(features, { lat, lon }, now = Date.now()) {
  const candidates = features
    .map(({ geometry, properties }) => {
      const [x, y] = geometry.coordinates
      return { properties, distance: Math.hypot((x - lon) * Math.cos(lat * DEG), y - lat) * 60 }
    })
    .filter(({ properties, distance }) =>
      distance <= NEARBY_NM && properties.temp && now - Date.parse(properties.timestamp) < STALE_MS)
    .sort((a, b) => !a.properties.cond_en - !b.properties.cond_en || a.distance - b.distance)
  return candidates[0]?.properties ?? null
}

/** @param {{ lat: number, lon: number, elevation: number }} airport */
export async function fetchWeather(airport, abortSignal) {
  const signal = AbortSignal.any([abortSignal, AbortSignal.timeout(TIMEOUT_MS)])
  const [stations, modelPercent, ...humidity] = await Promise.all([
    query('CURRENT_CONDITIONS', airport, NEARBY_NM / 60, signal),
    modelValue('HRDPS.CONTINENTAL_NT', airport, signal),
    ...PROFILE_HPA.map((hPa) => modelValue(`HRDPS.CONTINENTAL.PRES_HR.${hPa}`, airport, signal)),
  ])
  const station = pickStation(stations, airport)
  if (!station) throw new Error('No recent weather report near this airport')
  return buildWeather({
    observation: parseObservation(station),
    profile: PROFILE_HPA.map((hPa, i) => ({ hPa, humidity: humidity[i] })).filter((l) => l.humidity !== null),
    modelCover: modelPercent === null ? null : modelPercent / 100,
    elevation: airport.elevation,
  })
}

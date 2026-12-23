/**
 * Turns Environment Canada observations and model humidity into what the simulator draws: cloud
 * layers, precipitation and visibility. Pure functions; `geomet.js` does the downloading.
 *
 * The public observations say how much cloud there is and what is falling, but not how high the
 * cloud is or how far you can see. Heights are therefore estimated from the humidity at each
 * pressure level, and visibility from the reported weather.
 */
const KMH_PER_KT = 1.852
/** A level at least this humid (%) is taken to hold cloud. */
const CLOUDY_HUMIDITY = 75
const MIN_BASE_AGL = 300
const MIN_THICKNESS = 800
const MAX_THICKNESS = 4000
/** Layers closer together than this (ft) are drawn as one. */
const MIN_GAP = 1500
const MAX_LAYERS = 2

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** Standard-atmosphere height (ft above sea level) of a pressure level. */
export function pressureHeight(hPa, seaLevelHPa = 1013.25) {
  return 145366 * (1 - (hPa / seaLevelHPa) ** 0.190284)
}

/**
 * Reads a reported condition such as "Mostly Cloudy" or "Light Snow and Blowing Snow".
 * `cover` is 0..1, or null when the text says nothing about the sky. `visibilityNm` is null
 * when nothing restricts it.
 */
export function parseCondition(text) {
  const t = (text ?? '').toLowerCase()
  // Snow lifted off the ground hides the view but does not fall from a cloud.
  const falling = t.replace(/(drifting|blowing) snow/g, '')
  const intensity = /heavy/.test(falling) ? 1 : /light|drizzle|grains/.test(falling) ? 0.35 : 0.65

  let precipitation = null
  if (/snow|ice pellets|hail|flurr/.test(falling)) precipitation = { kind: 'snow', intensity }
  else if (/rain|drizzle|thunder/.test(falling)) precipitation = { kind: 'rain', intensity }

  let cover = null
  if (/mainly (sunny|clear)/.test(t)) cover = 0.2
  else if (/partly cloudy|sun and cloud/.test(t)) cover = 0.45
  else if (/mostly cloudy/.test(t)) cover = 0.75
  else if (/cloudy|overcast/.test(t)) cover = 1
  else if (/sunny|clear/.test(t)) cover = 0
  else if (precipitation) cover = /shower|flurr/.test(t) ? 0.8 : 1

  const limits = []
  if (/fog/.test(t)) limits.push(/patch|shallow/.test(t) ? 2 : 0.4)
  if (/mist|haze|smoke|dust/.test(t)) limits.push(2.5)
  if (/blowing snow/.test(t)) limits.push(1)
  if (precipitation?.kind === 'snow') limits.push(intensity > 0.9 ? 0.5 : intensity > 0.5 ? 1.5 : 4)
  if (precipitation?.kind === 'rain' && intensity > 0.5) limits.push(intensity > 0.9 ? 2.5 : 5)

  return { cover, precipitation, visibilityNm: limits.length ? Math.min(...limits) : null }
}

const number = (value) => {
  const n = parseFloat(value)
  return Number.isFinite(n) ? n : null
}

/** The fields the simulator uses from one CURRENT_CONDITIONS station, in aviation units. */
export function parseObservation(properties) {
  const speed = number(properties.speed)
  const gust = number(properties.gust)
  const calm = /calm/i.test(properties.speed ?? '')
  const pressure = number(properties.pres_en)
  return {
    station: properties.station_en,
    condition: properties.cond_en || null,
    temperature: number(properties.temp),
    dewpoint: number(properties.dewpoint),
    windKt: calm ? 0 : speed === null ? null : speed / KMH_PER_KT,
    gustKt: gust === null ? null : gust / KMH_PER_KT,
    /** Degrees true the wind blows from. */
    windFrom: number(properties.bearing),
    seaLevelHPa: pressure === null ? null : pressure * 10,
    observedAt: properties.timestamp,
  }
}

/**
 * Places the reported cloud amount at the heights where the air is humid enough to hold it.
 *
 * @param {object} args
 * @param {number} args.cover 0..1
 * @param {{ hPa: number, humidity: number }[]} args.profile
 * @param {number} args.elevation of the field, ft
 * @returns {{ base: number, top: number, cover: number }[]} ft above sea level, lowest first
 */
export function cloudLayers({ cover, profile, elevation, seaLevelHPa, temperature, dewpoint, precipitation }) {
  if (cover < 0.05) return []
  const spread = temperature === null || dewpoint === null ? null : Math.max(0, temperature - dewpoint)
  // Rising air cools to its dewpoint about 400 ft up for each degree of spread.
  const condensation = elevation + Math.max(MIN_BASE_AGL, spread === null ? 3000 : spread * 400)
  const levels = profile
    .map(({ hPa, humidity }) => ({ height: pressureHeight(hPa, seaLevelHPa ?? undefined), humidity }))
    .filter((level) => level.height > elevation + MIN_BASE_AGL)
    .sort((a, b) => a.height - b.height)

  let groups = []
  let open = null
  for (const [i, level] of levels.entries()) {
    if (level.humidity < CLOUDY_HUMIDITY) {
      open = null
      continue
    }
    if (!open) {
      // Cloud down to the lowest level continues to where surface air condenses.
      open = { base: i === 0 ? Math.min(condensation, level.height) : level.height, top: level.height, humidity: 0 }
      groups.push(open)
    }
    open.top = level.height
    open.humidity = Math.max(open.humidity, level.humidity)
  }

  if (!groups.length) {
    // The model has it dry but someone saw cloud: use its most humid level.
    const wettest = levels.reduce((best, level) => (level.humidity > (best?.humidity ?? 0) ? level : best), null)
    const base = wettest?.height ?? condensation
    groups = [{ base, top: base, humidity: wettest?.humidity ?? 0 }]
  }
  // Whatever is falling at the field comes from low cloud, even if the model misses it.
  if (precipitation && groups[0].base > elevation + 6000) {
    groups.unshift({ base: condensation, top: condensation, humidity: 100 })
  }

  const merged = []
  for (const { base, top, humidity } of groups) {
    const thickness = clamp(top - base, MIN_THICKNESS + cover * 700, MAX_THICKNESS)
    const layer = { base, top: base + thickness, humidity }
    const below = merged.at(-1)
    if (below && layer.base - below.top < MIN_GAP) {
      below.top = Math.min(Math.max(below.top, layer.top), below.base + MAX_THICKNESS)
      below.humidity = Math.max(below.humidity, humidity)
    } else merged.push(layer)
  }

  // The lowest layer hides the ones above it, so it is the amount the observer reported.
  return merged.slice(0, MAX_LAYERS).map((layer, i) => ({
    base: Math.round(layer.base / 100) * 100,
    top: Math.round(layer.top / 100) * 100,
    cover: i === 0 ? cover : cover * 0.7,
  }))
}

/** Everything the simulator needs, from an observation, the humidity profile and model cloud (0..1). */
export function buildWeather({ observation, profile, modelCover, elevation }) {
  const parsed = parseCondition(observation.condition)
  const cover = parsed.cover ?? modelCover ?? 0
  return {
    ...observation,
    elevation,
    cover,
    precipitation: parsed.precipitation,
    visibilityNm: parsed.visibilityNm,
    layers: cloudLayers({ ...observation, cover, profile, elevation, precipitation: parsed.precipitation }),
  }
}

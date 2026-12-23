import { describe, expect, it } from 'vitest'
import { atmosphereAt } from './atmosphere.js'
import { CloudField, forEachPuff } from './cloudField.js'
import { buildWeather, cloudLayers, parseCondition, parseObservation, pressureHeight } from './conditions.js'
import { pickStation } from './geomet.js'

describe('reported conditions', () => {
  it.each([
    ['Sunny', 0],
    ['Mainly Clear', 0.2],
    ['Partly Cloudy', 0.45],
    ['Mostly Cloudy', 0.75],
    ['Cloudy', 1],
    ['Light Rain', 1],
    ['Mist', null],
    [null, null],
  ])('reads the cloud amount in %s', (text, cover) => {
    expect(parseCondition(text).cover).toBe(cover)
  })

  it('tells rain from snow and how heavy it is', () => {
    expect(parseCondition('Light Rain').precipitation).toEqual({ kind: 'rain', intensity: 0.35 })
    expect(parseCondition('Heavy Snow').precipitation).toEqual({ kind: 'snow', intensity: 1 })
    expect(parseCondition('Mostly Cloudy').precipitation).toBeNull()
  })

  it('treats drifting and blowing snow as poor visibility, not snowfall', () => {
    expect(parseCondition('Drifting Snow').precipitation).toBeNull()
    expect(parseCondition('Blowing Snow')).toMatchObject({ precipitation: null, visibilityNm: 1 })
    expect(parseCondition('Light Snow and Drifting Snow').precipitation.kind).toBe('snow')
  })
})

describe('observations', () => {
  const properties = { station_en: 'Somewhere', cond_en: 'Cloudy', temp: '-12.2', dewpoint: '-16.9', speed: '37', gust: '', bearing: '225.0', pres_en: '102.3', timestamp: '2026-12-23T17:00:00Z' }

  it('converts to aviation units and leaves gaps as null', () => {
    const o = parseObservation(properties)
    expect(o.windKt).toBeCloseTo(20, 0)
    expect(o.gustKt).toBeNull()
    expect(o.seaLevelHPa).toBeCloseTo(1023)
    expect(parseObservation({ ...properties, speed: 'calm', bearing: '' })).toMatchObject({ windKt: 0, windFrom: null })
  })

  it('picks the nearest fresh station that reports the sky', () => {
    const at = (name, lon, patch) => ({ geometry: { coordinates: [lon, 50] }, properties: { ...properties, station_en: name, ...patch } })
    const now = Date.parse('2026-12-23T17:30:00Z')
    const place = { lat: 50, lon: -100 }
    const stations = [at('no sky', -100.01, { cond_en: '' }), at('old', -100.02, { timestamp: '2026-12-23T09:00:00Z' }), at('good', -100.2), at('far', -102)]
    expect(pickStation(stations, place, now).station_en).toBe('good')
    expect(pickStation([at('far', -102)], place, now)).toBeNull()
  })
})

describe('cloud layers', () => {
  const profileOf = (humidities) => [950, 900, 850, 800, 700, 600, 500].map((hPa, i) => ({ hPa, humidity: humidities[i] }))
  const base = { cover: 1, elevation: 0, seaLevelHPa: 1013, temperature: 10, dewpoint: 7, precipitation: null }

  it('has none in a clear sky', () => {
    expect(cloudLayers({ ...base, cover: 0, profile: profileOf([90, 90, 90, 90, 90, 90, 90]) })).toEqual([])
  })

  it('puts cloud where the air is humid', () => {
    const [layer, ...others] = cloudLayers({ ...base, profile: profileOf([40, 40, 40, 40, 90, 40, 40]) })
    expect(others).toEqual([])
    expect(Math.abs(layer.base - pressureHeight(700, 1013))).toBeLessThan(100)
  })

  it('brings low cloud down to where surface air condenses', () => {
    const [layer] = cloudLayers({ ...base, profile: profileOf([95, 95, 40, 40, 40, 40, 40]) })
    expect(layer.base).toBe(1200)
  })

  it('keeps separate layers apart, lowest first', () => {
    const layers = cloudLayers({ ...base, profile: profileOf([95, 40, 40, 40, 40, 90, 40]) })
    expect(layers).toHaveLength(2)
    expect(layers[1].base).toBeGreaterThan(layers[0].top)
  })

  it('still draws reported cloud and precipitation when the model is dry or missing', () => {
    expect(cloudLayers({ ...base, profile: profileOf([10, 20, 30, 20, 10, 10, 10]) })).toHaveLength(1)
    expect(cloudLayers({ ...base, profile: [] })).toHaveLength(1)
    const [low] = cloudLayers({ ...base, profile: profileOf([10, 10, 10, 10, 10, 10, 90]), precipitation: { kind: 'rain' } })
    expect(low.base).toBeLessThan(3000)
  })

  it('uses the model cloud amount only when the report has none', () => {
    const observation = { condition: null, temperature: 10, dewpoint: 7, seaLevelHPa: 1013 }
    const args = { profile: [], modelCover: 0.6, elevation: 0 }
    expect(buildWeather({ observation, ...args }).cover).toBe(0.6)
    expect(buildWeather({ observation: { ...observation, condition: 'Sunny' }, ...args }).cover).toBe(0)
  })
})

describe('cloud field', () => {
  const shareWithPuffs = (cover) => {
    let puffs = 0
    let points = 0
    forEachPuff(new CloudField(1, 3), 0, 0, 20000, 190, () => points++)
    forEachPuff(new CloudField(cover, 3), 0, 0, 20000, 190, () => puffs++)
    return puffs / points
  }

  it('fills more of the sky as cover rises', () => {
    expect(shareWithPuffs(0)).toBe(0)
    expect(shareWithPuffs(0.2)).toBeGreaterThan(0.03)
    expect(shareWithPuffs(0.45)).toBeGreaterThan(shareWithPuffs(0.2))
    expect(shareWithPuffs(0.75)).toBeGreaterThan(0.5)
    expect(shareWithPuffs(0.75)).toBeLessThan(0.85)
    expect(shareWithPuffs(1)).toBe(1)
  })
})

describe('atmosphere', () => {
  const clearFog = { near: 80, far: 5000 }
  const overcast = [{ base: 2000, top: 4000, cover: 1 }]

  it('changes nothing on a clear day', () => {
    expect(atmosphereAt({ layers: [], height: 200, inCloud: 0, visibilityNm: null, clearFog })).toEqual({ gloom: 0, haze: 0, fog: clearFog })
  })

  it('is dull under overcast and sunny on top', () => {
    const at = (height) => atmosphereAt({ layers: overcast, height, inCloud: 0, visibilityNm: null, clearFog }).gloom
    expect(at(0)).toBe(1)
    expect(at(500)).toBe(0)
  })

  it('closes visibility in cloud and fog', () => {
    const cloud = atmosphereAt({ layers: overcast, height: 300, inCloud: 1, visibilityNm: null, clearFog })
    expect(cloud.fog.far).toBeLessThan(200)
    const mist = atmosphereAt({ layers: [], height: 0, inCloud: 0, visibilityNm: 1, clearFog })
    expect(mist.fog.far).toBe(400)
  })
})

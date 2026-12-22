import { describe, expect, it } from 'vitest'
import { TILE_PIXELS, selectTiles, toWorld, worldWidthNm } from './tileMath.js'

const calgary = toWorld(51.11, -113.99)
const nm = 1 / worldWidthNm(51.11)
const view = (overrides) => ({
  camera: { ...calgary, height: 0.015 * nm },
  reach: 3 * nm,
  focalPixels: 1200,
  maxZoom: 19,
  maxTiles: 1000,
  isVisible: () => true,
  isMissing: () => false,
  ...overrides,
})
const containing = (leaves, { x, y }) =>
  leaves.filter((t) => Math.floor(x * 2 ** t.z) === t.x && Math.floor(y * 2 ** t.z) === t.y)

describe('toWorld', () => {
  it('matches known slippy-map tile numbers', () => {
    expect(toWorld(0, 0)).toEqual({ x: 0.5, y: 0.5 })
    expect(Math.floor(calgary.x * 2 ** 10)).toBe(187)
    expect(Math.floor(calgary.y * 2 ** 10)).toBe(342)
  })
})

describe('selectTiles', () => {
  it('uses the finest tiles under the camera and coarser ones far away', () => {
    const { leaves } = selectTiles(view())
    expect(containing(leaves, calgary).map((t) => t.z)).toEqual([19])
    const [far] = containing(leaves, { x: calgary.x + 2.9 * nm, y: calgary.y })
    expect(far.z).toBeLessThan(17)
  })

  it('never magnifies imagery on screen when finer tiles exist', () => {
    const v = view({ camera: { ...calgary, height: 0.3 * nm } })
    for (const t of selectTiles(v).leaves) {
      if (t.z < v.maxZoom) expect((2 ** -t.z * v.focalPixels) / t.distance).toBeLessThanOrEqual(TILE_PIXELS)
    }
  })

  it('covers the ground within reach exactly once', () => {
    const { leaves } = selectTiles(view())
    for (let i = 0; i < 200; i++) {
      const r = 2.95 * nm * ((i % 20) / 20)
      const point = { x: calgary.x + r * Math.cos(i), y: calgary.y + r * Math.sin(i) }
      expect(containing(leaves, point)).toHaveLength(1)
    }
  })

  it('stays within the tile budget', () => {
    expect(selectTiles(view({ maxTiles: 60 })).leaves.length).toBeLessThanOrEqual(60)
  })

  it('does not look for finer tiles where imagery is missing or out of view', () => {
    const missing = selectTiles(view({ isMissing: (z) => z >= 16 })).leaves
    expect(Math.max(...missing.map((t) => t.z))).toBe(16)
    const hidden = selectTiles(view({ isVisible: () => false }))
    expect(hidden.parents).toEqual([])
  })
})

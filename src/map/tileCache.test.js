import { afterEach, expect, it, vi } from 'vitest'
import { TileCache } from './tileCache.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
let fetched

function serve({ tilemap }) {
  fetched = []
  vi.stubGlobal('createImageBitmap', async () => ({ close() {} }))
  vi.stubGlobal('fetch', async (url) => {
    fetched.push(url)
    if (url.includes('/tilemap/')) return tilemap()
    return { ok: true, status: 200, blob: async () => ({}) }
  })
}

afterEach(() => vi.unstubAllGlobals())

it('only downloads fine tiles that the server says exist', async () => {
  // Row 0: the first tile exists, the second does not.
  serve({ tilemap: () => ({ ok: true, json: async () => ({ data: [1, ...new Array(63).fill(0)] }) }) })
  const cache = new TileCache(1)
  const tiles = [{ z: 19, x: 80, y: 160 }, { z: 19, x: 81, y: 160 }]
  cache.want(tiles)
  await settle()
  cache.want(tiles)
  await settle()
  expect(cache.texture('19/80/160')).not.toBeNull()
  expect(cache.isMissing('19/81/160')).toBe(true)
  expect(fetched.filter((url) => url.includes('/tilemap/'))).toHaveLength(1)
  expect(fetched.filter((url) => url.includes('/tile/'))).toHaveLength(1)
  cache.dispose()
})

it('tries the tiles anyway when availability is unknown', async () => {
  serve({ tilemap: () => ({ ok: false, status: 500 }) })
  const cache = new TileCache(1)
  cache.want([{ z: 19, x: 80, y: 160 }])
  await settle()
  cache.want([{ z: 19, x: 80, y: 160 }])
  await settle()
  expect(cache.texture('19/80/160')).not.toBeNull()
  cache.dispose()
})

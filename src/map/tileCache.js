import { LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, Texture } from 'three'
import { tileKey } from './tileMath.js'

/** `blankTile=false` asks for a 404 where there is no imagery, not a "Map data not available" picture. */
const tileUrl = ({ z, x, y }) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`

const MAX_REQUESTS = 16
// About 350 KB of video memory each, with mipmaps.
const MAX_TEXTURES = 500
const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 3000

/** Downloads tile images and keeps the recently used ones as textures. */
export class TileCache {
  constructor(anisotropy) {
    this.anisotropy = anisotropy
    /** key → { status: 'loading' | 'ready' | 'failed' | 'missing', texture, lastUsed, ... } */
    this.entries = new Map()
    this.loading = 0
    this.clock = 0
  }

  texture(key) {
    return this.entries.get(key)?.texture ?? null
  }

  isMissing(key) {
    return this.entries.get(key)?.status === 'missing'
  }

  /**
   * Call with every tile the current view uses, most urgent first. Starts what fits in the request
   * limit, abandons downloads that are no longer wanted, and drops the longest-unused textures.
   */
  want(tiles) {
    this.clock++
    const now = performance.now()
    const wanted = tiles.map((tile) => {
      const key = tileKey(tile.z, tile.x, tile.y)
      const entry = this.entries.get(key)
      if (entry) entry.lastUsed = this.clock
      return { tile, key, entry }
    })
    for (const [key, entry] of this.entries) {
      if (entry.status === 'loading' && entry.lastUsed !== this.clock) {
        entry.abort.abort()
        this.entries.delete(key)
        this.loading--
      }
    }
    for (const { tile, key, entry } of wanted) {
      if (this.loading >= MAX_REQUESTS) break
      if (!entry || (entry.status === 'failed' && now >= entry.retryAt)) this.load(tile, key, entry?.attempts ?? 0)
    }
    this.evict()
  }

  async load(tile, key, attempts) {
    const entry = { status: 'loading', texture: null, lastUsed: this.clock, attempts: attempts + 1, abort: new AbortController() }
    this.entries.set(key, entry)
    this.loading++
    const { signal } = entry.abort
    let status
    try {
      const response = await fetch(tileUrl(tile), { signal })
      if (response.status === 404) {
        status = 'missing'
      } else {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        // Decoded off the main thread, so new tiles don't make the flight stutter.
        const image = await createImageBitmap(await response.blob(), { imageOrientation: 'flipY' })
        if (signal.aborted) {
          image.close()
          return
        }
        entry.texture = this.createTexture(image)
        status = 'ready'
      }
    } catch (error) {
      if (signal.aborted) return
      status = entry.attempts < MAX_ATTEMPTS ? 'failed' : 'missing'
      entry.retryAt = performance.now() + RETRY_DELAY_MS * entry.attempts
      if (status === 'missing') console.warn(`No map imagery for tile ${key}:`, error)
    }
    if (signal.aborted) return
    entry.status = status
    this.loading--
  }

  createTexture(image) {
    const texture = new Texture(image)
    texture.flipY = false // ImageBitmaps are flipped while decoding instead.
    texture.colorSpace = SRGBColorSpace
    texture.magFilter = LinearFilter
    texture.minFilter = LinearMipmapLinearFilter
    texture.anisotropy = this.anisotropy
    texture.needsUpdate = true
    return texture
  }

  evict() {
    const textures = [...this.entries].filter(([, entry]) => entry.texture)
    const excess = textures.length - MAX_TEXTURES
    if (excess <= 0) return
    textures.sort(([, a], [, b]) => a.lastUsed - b.lastUsed)
    for (const [key, entry] of textures.slice(0, excess)) {
      if (entry.lastUsed === this.clock) break // Never drop a tile that is on screen.
      release(entry)
      this.entries.delete(key)
    }
  }

  dispose() {
    for (const entry of this.entries.values()) {
      entry.abort.abort()
      release(entry)
    }
    this.entries.clear()
    this.loading = 0
  }
}

function release({ texture }) {
  texture?.image.close()
  texture?.dispose()
}

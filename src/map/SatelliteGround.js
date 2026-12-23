import { Box3, Color, Frustum, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three'
import { TileCache } from './tileCache.js'
import { selectTiles, tileKey, toWorld, worldWidthNm } from './tileMath.js'

// Cities have imagery this fine; elsewhere the cache reports what is missing and coarser tiles stay.
const MAX_ZOOM = 21
const MAX_TILES = 320
const SELECT_INTERVAL_MS = 100
// Tiles this fraction of their width outside the view still load, ready for when the camera turns.
const VIEW_MARGIN = 0.4
const UNLOADED_COLOR = '#3d5a3a'

/**
 * Satellite imagery on the local XY plane (+X east, +Y north) with the aircraft at the origin.
 * Works outside React: call `update` every frame, and `dispose` when finished.
 */
export class SatelliteGround {
  constructor({ unitsPerNm, anisotropy }) {
    this.unitsPerNm = unitsPerNm
    this.cache = new TileCache(anisotropy)
    this.geometry = new PlaneGeometry(1, 1)
    this.meshes = new Map()
    this.spares = []
    this.anchor = null
    this.lastSelect = -Infinity
    /** Shared by every tile's material. */
    this.tint = new Color(1, 1, 1)

    this.object = new Group()
    /** Holds the tiles, laid out around `anchor` and slid under the aircraft as one. */
    this.tiles = new Group()
    this.backdrop = new Mesh(this.geometry, new MeshBasicMaterial({ color: UNLOADED_COLOR, toneMapped: false, depthWrite: false }))
    this.backdrop.renderOrder = -100
    this.object.add(this.backdrop, this.tiles)
  }

  /**
   * @param {{ lat: number, lon: number }} position the aircraft's
   * @param {number} reach how far the ground must extend, in scene units
   * @param {number} viewportHeight in device pixels
   * @param {number} brightness 1 in sunshine, less under cloud
   */
  update({ position, reach, camera, viewportHeight, brightness = 1 }) {
    this.tint.setScalar(brightness)
    this.backdrop.material.color.set(UNLOADED_COLOR).multiplyScalar(brightness)
    const here = toWorld(position.lat, position.lon)
    const width = worldWidthNm(position.lat) * this.unitsPerNm
    if (!this.anchor) this.anchor = { ...here, width }
    const { anchor, tiles } = this
    tiles.scale.setScalar(width / anchor.width)
    tiles.position.set((anchor.x - here.x) * width, (here.y - anchor.y) * width, 0)
    this.backdrop.scale.setScalar(reach * 2)

    const now = performance.now()
    if (now - this.lastSelect < SELECT_INTERVAL_MS) return
    this.lastSelect = now
    this.select({ reach: reach / width, camera, viewportHeight })
  }

  select({ reach, camera, viewportHeight }) {
    const { anchor, cache, tiles } = this
    tiles.updateWorldMatrix(true, false)
    camera.updateMatrixWorld()
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(tiles.matrixWorld),
    )
    const eye = tiles.worldToLocal(new Vector3().setFromMatrixPosition(camera.matrixWorld))
    const box = new Box3()

    const { leaves, parents } = selectTiles({
      camera: { x: anchor.x + eye.x / anchor.width, y: anchor.y - eye.y / anchor.width, height: Math.abs(eye.z) / anchor.width },
      reach,
      focalPixels: viewportHeight / (2 * Math.tan((camera.fov * Math.PI) / 360)),
      maxZoom: MAX_ZOOM,
      maxTiles: MAX_TILES,
      isVisible: (z, x, y) => {
        const { cx, cy, size } = this.placement(z, x, y)
        const half = size * (0.5 + VIEW_MARGIN)
        box.min.set(cx - half, cy - half, 0)
        box.max.set(cx + half, cy + half, 0)
        return frustum.intersectsBox(box)
      },
      isMissing: (z, x, y) => cache.isMissing(wrappedKey(z, x, y)),
    })

    const visible = leaves.filter((tile) => tile.visible)
    // The coarsest tiles first, so there is ground everywhere, then outward from the camera. A tile
    // is never further away than the finer tiles inside it, so stand-ins always come first.
    const tilesInUse = [...parents, ...visible]
    const coarse = Math.min(...tilesInUse.map((tile) => tile.z)) + 1
    const rank = (tile) => (tile.z <= coarse ? 0 : tile.distance)
    const wanted = tilesInUse.sort((a, b) => rank(a) - rank(b) || a.z - b.z)
    cache.want(wanted.map(({ z, x, y }) => ({ z, x: wrapX(z, x), y })))
    this.show(visible)
  }

  /** Shows each tile, or the closest coarser one that has loaded. */
  show(visible) {
    const shown = new Set()
    for (const tile of visible) {
      let { z, x, y } = tile
      let texture = null
      while (z >= 0 && !(texture = this.cache.texture(wrappedKey(z, x, y)))) {
        z--
        x = Math.floor(x / 2)
        y = Math.floor(y / 2)
      }
      const key = tileKey(z, x, y)
      if (!texture || shown.has(key)) continue
      shown.add(key)
      const mesh = this.meshes.get(key) ?? this.addMesh(key, z, x, y)
      mesh.material.map = texture
    }
    for (const [key, mesh] of this.meshes) {
      if (shown.has(key)) continue
      this.tiles.remove(mesh)
      this.meshes.delete(key)
      this.spares.push(mesh)
    }
  }

  addMesh(key, z, x, y) {
    let mesh = this.spares.pop()
    if (!mesh) {
      // All tiles share one plane; draw order, not depth, puts finer ones on top.
      mesh = new Mesh(this.geometry, new MeshBasicMaterial({ map: this.cache.texture(wrappedKey(z, x, y)), toneMapped: false, depthWrite: false }))
      mesh.material.color = this.tint
    }
    const { cx, cy, size } = this.placement(z, x, y)
    mesh.position.set(cx, cy, 0)
    mesh.scale.set(size, size, 1)
    mesh.renderOrder = z - 50
    this.meshes.set(key, mesh)
    this.tiles.add(mesh)
    return mesh
  }

  /** A tile's centre and width in the `tiles` group. */
  placement(z, x, y) {
    const { anchor } = this
    const size = 2 ** -z
    return {
      cx: ((x + 0.5) * size - anchor.x) * anchor.width,
      cy: (anchor.y - (y + 0.5) * size) * anchor.width,
      size: size * anchor.width,
    }
  }

  dispose() {
    this.cache.dispose()
    this.geometry.dispose()
    this.backdrop.material.dispose()
    for (const mesh of [...this.meshes.values(), ...this.spares]) mesh.material.dispose()
    this.meshes.clear()
    this.spares.length = 0
    this.tiles.clear()
  }
}

/** Tiles repeat around the world, so the ground continues across the antimeridian. */
function wrapX(z, x) {
  const scale = 2 ** z
  return ((x % scale) + scale) % scale
}
const wrappedKey = (z, x, y) => tileKey(z, wrapX(z, x), y)

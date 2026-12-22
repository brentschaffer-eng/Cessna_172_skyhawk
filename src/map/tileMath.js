/**
 * Web Mercator tile maths for the satellite ground. Positions are "world" coordinates: 0..1 from
 * the antimeridian eastward (x) and from the top of the map southward (y), so a tile at zoom `z`
 * is 2^-z wide.
 */
const DEG = Math.PI / 180
export const TILE_PIXELS = 256
const NM_AROUND_EQUATOR = 360 * 60

export function toWorld(lat, lon) {
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.log(Math.tan(lat * DEG) + 1 / Math.cos(lat * DEG)) / Math.PI) / 2,
  }
}

/** Nautical miles spanned by one whole world width at this latitude. */
export const worldWidthNm = (lat) => NM_AROUND_EQUATOR * Math.cos(lat * DEG)

export const tileKey = (z, x, y) => `${z}/${x}/${y}`

/** Distance from the camera to the nearest point of a tile, and the same measured along the ground. */
function tileDistance(camera, z, x, y) {
  const size = 2 ** -z
  const dx = Math.max(x * size - camera.x, 0, camera.x - (x + 1) * size)
  const dy = Math.max(y * size - camera.y, 0, camera.y - (y + 1) * size)
  const ground = Math.hypot(dx, dy)
  return { ground, slant: Math.hypot(ground, camera.height) }
}

/**
 * Chooses the tiles that make every part of the visible ground sharp on screen: fine ones close to
 * the camera, coarser ones toward the horizon. Starts from a few tiles spanning `reach` and keeps
 * splitting whichever is most magnified until none has pixels bigger than a screen pixel, or
 * `maxTiles` is reached.
 *
 * @param {object} view
 * @param {{ x: number, y: number, height: number }} view.camera in world coordinates
 * @param {number} view.reach how far the ground is drawn, in world coordinates
 * @param {number} view.focalPixels screen pixels covered by an object as wide as it is distant
 * @param {number} view.maxZoom
 * @param {number} view.maxTiles
 * @param {(z: number, x: number, y: number) => boolean} view.isVisible
 * @param {(z: number, x: number, y: number) => boolean} view.isMissing true where no imagery exists
 * @returns {{ leaves: object[], parents: object[] }} the tiles to show, and the coarser ones they
 *   came from, which stand in for them while they load. `x` can lie outside 0..2^z near the
 *   antimeridian.
 */
export function selectTiles({ camera, reach, focalPixels, maxZoom, maxTiles, isVisible, isMissing }) {
  const makeTile = (z, x, y) => {
    const { ground, slant } = tileDistance(camera, z, x, y)
    if (ground > reach) return null
    const visible = isVisible(z, x, y)
    const magnification = (2 ** -z * focalPixels) / (slant * TILE_PIXELS)
    const splittable = visible && z < maxZoom && magnification > 1 && !isMissing(z, x, y)
    return { z, x, y, visible, distance: slant, magnification: splittable ? magnification : 0 }
  }

  const rootZoom = Math.max(0, Math.min(maxZoom, Math.floor(-Math.log2(reach))))
  const leaves = []
  const parents = []
  const add = (z, x, y) => {
    if (y < 0 || y >= 2 ** z) return
    const tile = makeTile(z, x, y)
    if (tile) leaves.push(tile)
  }

  const scale = 2 ** rootZoom
  for (let x = Math.floor((camera.x - reach) * scale); x <= Math.floor((camera.x + reach) * scale); x++) {
    for (let y = Math.floor((camera.y - reach) * scale); y <= Math.floor((camera.y + reach) * scale); y++) {
      add(rootZoom, x, y)
    }
  }

  while (leaves.length + 3 <= maxTiles) {
    let worst = -1
    for (let i = 0; i < leaves.length; i++) {
      if (leaves[i].magnification > (leaves[worst]?.magnification ?? 0)) worst = i
    }
    if (worst < 0) break
    const [tile] = leaves.splice(worst, 1)
    parents.push(tile)
    for (let i = 0; i < 4; i++) add(tile.z + 1, tile.x * 2 + (i & 1), tile.y * 2 + (i >> 1))
  }
  return { leaves, parents }
}

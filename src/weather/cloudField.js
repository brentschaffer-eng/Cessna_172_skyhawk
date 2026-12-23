/**
 * Where the clouds of a layer are. The field is a fixed pattern of noise over the ground, cut off
 * at whatever level leaves the wanted share of sky covered, so the same maths places the drawn
 * puffs and tells when the aircraft is inside one. Distances are scene units.
 */
export const PUFF_SPACING = 190
/** Size of the largest cloud features. */
const FEATURE_SIZE = 1500
const QUANTILE_SAMPLES = 4096

const clamp01 = (v) => Math.min(1, Math.max(0, v))

/** Repeatable pseudo-random number in 0..1 for a grid point. */
export function hash(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = (x - ix) ** 2 * (3 - 2 * (x - ix))
  const fy = (y - iy) ** 2 * (3 - 2 * (y - iy))
  const top = hash(ix, iy, seed) * (1 - fx) + hash(ix + 1, iy, seed) * fx
  const bottom = hash(ix, iy + 1, seed) * (1 - fx) + hash(ix + 1, iy + 1, seed) * fx
  return top * (1 - fy) + bottom * fy
}

const cloudNoise = (x, y, seed) =>
  0.6 * valueNoise(x / FEATURE_SIZE, y / FEATURE_SIZE, seed) +
  0.4 * valueNoise((x / FEATURE_SIZE) * 2.7, (y / FEATURE_SIZE) * 2.7, seed + 17)

let quantiles = null
/** The noise level that this share of the field lies above. */
function levelForShare(share) {
  if (share <= 0) return Infinity
  if (share >= 1) return -Infinity
  quantiles ??= Float32Array.from({ length: QUANTILE_SAMPLES }, (_, i) =>
    cloudNoise((i % 64) * 731, Math.floor(i / 64) * 677, 1)).sort()
  return quantiles[Math.floor((1 - share) * QUANTILE_SAMPLES)]
}

export class CloudField {
  constructor(cover, seed) {
    this.seed = seed
    this.solid = cover >= 0.95
    // Puffs are wider than their spacing, so they cover more sky than the points they stand on.
    this.level = levelForShare(this.solid ? 1 : cover ** 1.4)
  }

  /** 0 in clear sky, rising to 1 in the middle of a cloud. */
  strength(x, y) {
    const noise = cloudNoise(x, y, this.seed)
    return this.solid ? 0.6 + 0.4 * noise : clamp01((noise - this.level) / 0.12)
  }
}

/** Calls `visit(x, y, strength, random)` for every puff within `radius` of a point, on a grid `spacing` apart. */
export function forEachPuff(field, cx, cy, radius, spacing, visit) {
  const reach = Math.ceil(radius / spacing)
  const gx = Math.round(cx / spacing)
  const gy = Math.round(cy / spacing)
  for (let iy = gy - reach; iy <= gy + reach; iy++) {
    for (let ix = gx - reach; ix <= gx + reach; ix++) {
      const random = hash(ix, iy, field.seed + 5)
      const x = (ix + 0.8 * (random - 0.5)) * spacing
      const y = (iy + 0.8 * (hash(ix, iy, field.seed + 9) - 0.5)) * spacing
      if (Math.hypot(x - cx, y - cy) > radius) continue
      const strength = field.strength(x, y)
      if (strength > 0) visit(x, y, strength, random)
    }
  }
}

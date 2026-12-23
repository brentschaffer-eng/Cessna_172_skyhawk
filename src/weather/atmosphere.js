/** How the weather changes light, sky colour and visibility at the aircraft. */
const UNITS_PER_NM = 400
const FT_PER_UNIT = 10
/** How far you can see inside cloud, in scene units. */
const CLOUD_FOG = { near: 25, far: 190 }

const mix = (a, b, t) => a + (b - a) * t
const clamp01 = (v) => Math.min(1, Math.max(0, v))

/**
 * @param {object} args
 * @param {{ base: number, top: number, cover: number }[]} args.layers ft above the field
 * @param {number} args.height of the aircraft above the field, scene units
 * @param {number} args.inCloud 0..1
 * @param {number | null} args.visibilityNm
 * @param {{ near: number, far: number }} args.clearFog fog distances in clear air at this height
 * @returns {{ gloom: number, haze: number, fog: { near: number, far: number } }} `gloom` is how much
 *   the cloud overhead blocks the sun; `haze` how grey the horizon is. Both 0..1.
 */
export function atmosphereAt({ layers, height, inCloud, visibilityNm, clearFog }) {
  let sunshine = 1
  for (const { base, top, cover } of layers) {
    const above = clamp01((top / FT_PER_UNIT - height) / ((top - base) / FT_PER_UNIT))
    sunshine *= 1 - above * cover ** 2
  }

  let { near, far } = clearFog
  let haze = 0
  if (visibilityNm !== null) {
    far = Math.min(far, visibilityNm * UNITS_PER_NM)
    near = Math.min(near, far * 0.15)
    haze = clamp01(1 - visibilityNm / 6)
  }
  // Blended by ratio, so visibility closes in evenly instead of all at the end.
  const closeIn = (from, to) => from * (Math.min(from, to) / from) ** inCloud
  return {
    gloom: 1 - sunshine,
    haze: mix(haze, 1, inCloud),
    fog: { near: closeIn(near, CLOUD_FOG.near), far: closeIn(far, CLOUD_FOG.far) },
  }
}

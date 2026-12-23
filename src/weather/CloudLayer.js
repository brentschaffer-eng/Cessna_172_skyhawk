import {
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three'
import { CloudField, PUFF_SPACING, forEachPuff } from './cloudField.js'

/** How far cloud is drawn, in scene units. */
export const CLOUD_REACH = 12000
/** Nearby cloud is made of small puffs; past this, fewer and larger ones reach the horizon. */
const NEAR_REACH = 3600
const BLEND = 500
const FAR_SCALE = 2.6
const MAX_PUFFS = 3400
const ARRANGE_INTERVAL_MS = 150
const FT_PER_UNIT = 10
const ATLAS_CELL = 128

/** Four soft, lumpy cloud shapes in one texture, drawn once in the browser. */
function createPuffTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS_CELL * 2
  const ctx = canvas.getContext('2d')
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let cell = 0; cell < 4; cell++) {
    const cx = ((cell % 2) + 0.5) * ATLAS_CELL
    const cy = (Math.floor(cell / 2) + 0.5) * ATLAS_CELL
    for (let i = 0; i < 120; i++) {
      const angle = random() * Math.PI * 2
      const out = Math.sqrt(random()) * ATLAS_CELL * 0.32
      const radius = ATLAS_CELL * (0.17 - (0.09 * out) / (ATLAS_CELL * 0.3)) * (0.7 + 0.6 * random())
      const x = cx + Math.cos(angle) * out
      const y = cy + Math.sin(angle) * out
      const blob = ctx.createRadialGradient(x, y, 0, x, y, radius)
      blob.addColorStop(0, 'rgba(255,255,255,0.3)')
      blob.addColorStop(0.5, 'rgba(255,255,255,0.14)')
      blob.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = blob
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
  }
  return new CanvasTexture(canvas)
}

const vertexShader = /* glsl */ `
  attribute vec4 puff;    // centre, radius
  attribute vec3 variety; // random 0..1, height within the layer 0..1, opacity
  uniform float flatness;
  varying vec2 vUv;
  varying float vLight;
  varying float vDistance;
  varying float vAlpha;

  void main() {
    vec4 center = modelViewMatrix * vec4(puff.xyz, 1.0);
    // Clouds are wider than tall: squash them when seen from the side, not from above or below.
    vec3 up = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    float side = length(up.xy);
    vec2 upOnScreen = side > 0.001 ? up.xy / side : vec2(0.0, 1.0);
    vec2 across = vec2(upOnScreen.y, -upOnScreen.x);
    float tall = mix(1.0, flatness, side);
    center.xy += (across * position.x + upOnScreen * position.y * tall) * 2.0 * puff.w;

    float turn = variety.x * 40.0;
    vec2 local = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy;
    vec2 cell = vec2(step(0.5, fract(variety.x * 7.0)), step(0.5, fract(variety.x * 13.0)));
    vUv = (clamp(local + 0.5, 0.0, 1.0) + cell) * 0.5;
    vLight = clamp(variety.y * 0.65 + 0.35 + position.y * 0.7 * side, 0.0, 1.0);
    vDistance = length(center.xyz);
    vAlpha = variety.z * smoothstep(20.0, 160.0, -center.z);
    gl_Position = projectionMatrix * center;
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 sunlit;
  uniform vec3 shaded;
  uniform vec3 haze;
  uniform float reach;
  uniform float opacity;
  varying vec2 vUv;
  varying float vLight;
  varying float vDistance;
  varying float vAlpha;

  void main() {
    float alpha = texture2D(map, vUv).a * opacity * vAlpha * (1.0 - smoothstep(0.65 * reach, 0.95 * reach, vDistance));
    if (alpha < 0.004) discard;
    vec3 color = mix(shaded, sunlit, vLight);
    gl_FragColor = vec4(mix(color, haze, smoothstep(0.08, 0.9, vDistance / reach) * 0.85), alpha);
    #include <colorspace_fragment>
  }
`

/**
 * One layer of cloud drawn as soft camera-facing puffs, on the local XY plane (+X east, +Y north,
 * +Z up) with the aircraft at the origin. Works outside React, like SatelliteGround.
 */
export class CloudLayer {
  /** @param {{ base: number, top: number, cover: number }} layer heights in ft above the field */
  constructor({ base, top, cover }, seed) {
    this.base = base / FT_PER_UNIT
    this.thickness = (top - base) / FT_PER_UNIT
    this.field = new CloudField(cover, seed)
    this.anchor = { x: 0, y: 0 }
    this.lastArrange = -Infinity
    this.puffs = []

    const plane = new PlaneGeometry(1, 1)
    this.geometry = new InstancedBufferGeometry()
    this.geometry.index = plane.index
    this.geometry.setAttribute('position', plane.getAttribute('position'))
    this.puffData = new InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 4), 4).setUsage(DynamicDrawUsage)
    this.varietyData = new InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 3), 3).setUsage(DynamicDrawUsage)
    this.geometry.setAttribute('puff', this.puffData)
    this.geometry.setAttribute('variety', this.varietyData)
    this.geometry.instanceCount = 0

    this.texture = createPuffTexture()
    // Thick, unbroken cloud lets less light through to its underside.
    const shaded = new Color('#b9c4d4').lerp(new Color('#8a94a3'), cover)
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      uniforms: {
        map: { value: this.texture },
        sunlit: { value: new Color('#ffffff') },
        shaded: { value: shaded },
        haze: { value: new Color() },
        reach: { value: CLOUD_REACH },
        opacity: { value: 0.92 },
        flatness: { value: 0.5 },
      },
    })
    this.object = new Mesh(this.geometry, this.material)
    this.object.frustumCulled = false
  }

  /** How deep in cloud a point is, 0..1. `x`, `y` in the cloud field; `height` in units above the field. */
  densityAt(x, y, height) {
    const edge = Math.min(20, this.thickness / 4)
    const vertical = Math.min((height - this.base) / edge, (this.base + this.thickness - height) / edge, 1)
    return vertical <= 0 ? 0 : vertical * Math.min(1, this.field.strength(x, y) * 2)
  }

  /**
   * @param {{ x: number, y: number }} position the aircraft's place in the drifting cloud field
   * @param {import('three').Color} haze colour distant cloud fades into
   */
  update({ position, haze, camera }) {
    this.object.position.set(this.anchor.x - position.x, this.anchor.y - position.y, 0)
    this.material.uniforms.haze.value.copy(haze)
    const now = performance.now()
    const moved = Math.hypot(this.anchor.x - position.x, this.anchor.y - position.y)
    if (now - this.lastArrange < ARRANGE_INTERVAL_MS && moved < NEAR_REACH / 4) return
    this.lastArrange = now
    this.arrange(position, camera)
  }

  /** Lists the puffs in range, furthest from the camera first so they blend correctly. */
  arrange(position, camera) {
    const { puffs, object } = this
    this.anchor = { ...position }
    object.position.set(0, 0, 0)
    object.updateWorldMatrix(true, false)
    const eye = object.worldToLocal(camera.position.clone())

    puffs.length = 0
    const add = (scale, x, y, strength, random) => {
      const radius = scale * (130 + 150 * strength * (0.75 + 0.5 * random))
      // Cloud bases are level; tops rise toward the middle of each cloud.
      const lift = strength * ((random * 7919) % 1)
      const half = Math.min(radius * 0.5, this.thickness / 2)
      const z = this.base + half + lift * Math.max(0, this.thickness - 2 * half)
      const dx = x - position.x
      const dy = y - position.y
      // The two sizes cross-fade where they meet.
      const farness = Math.min(1, Math.max(0, (Math.hypot(dx, dy) - NEAR_REACH + BLEND) / BLEND))
      const alpha = scale === 1 ? 1 - farness : farness
      if (alpha === 0) return
      puffs.push({ x: dx, y: dy, z, radius, random, lift, alpha, far: (dx - eye.x) ** 2 + (dy - eye.y) ** 2 + (z - eye.z) ** 2 })
    }
    forEachPuff(this.field, position.x, position.y, NEAR_REACH, PUFF_SPACING, (...puff) => add(1, ...puff))
    forEachPuff(this.field, position.x, position.y, CLOUD_REACH, PUFF_SPACING * FAR_SCALE, (...puff) => add(FAR_SCALE, ...puff))
    puffs.sort((a, b) => b.far - a.far)

    const count = Math.min(puffs.length, MAX_PUFFS)
    const skip = puffs.length - count
    for (let i = 0; i < count; i++) {
      const p = puffs[i + skip]
      this.puffData.setXYZW(i, p.x, p.y, p.z, p.radius)
      this.varietyData.setXYZ(i, p.random, p.lift, p.alpha)
    }
    this.puffData.needsUpdate = true
    this.varietyData.needsUpdate = true
    this.geometry.instanceCount = count
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
  }
}

import { BufferAttribute, BufferGeometry, Color, LineSegments, ShaderMaterial, Vector3 } from 'three'

const MAX_DROPS = 9000
/** Half-size of the box of falling drops kept around the camera, in units (about metres here). */
const HALF_BOX = 22
const METRES_PER_SECOND_PER_KT = 0.514
const LOOK = {
  rain: { fall: 9, streak: 0.028, color: '#c9d6e6', opacity: 0.55 },
  snow: { fall: 1.6, streak: 0.012, color: '#ffffff', opacity: 0.85 },
}
const MIN_STREAK = 0.09

const vertexShader = /* glsl */ `
  attribute float end;
  uniform vec3 travel;
  uniform vec3 streak;
  uniform float halfBox;
  varying float vFade;

  void main() {
    // Drops leaving one side of the box come back in on the other.
    vec3 p = mod(position + travel - cameraPosition + halfBox, 2.0 * halfBox) - halfBox;
    vFade = 1.0 - smoothstep(0.6 * halfBox, halfBox, length(p));
    gl_Position = projectionMatrix * viewMatrix * vec4(p + cameraPosition + streak * end, 1.0);
  }
`
const fragmentShader = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  varying float vFade;
  void main() {
    gl_FragColor = vec4(color, opacity * vFade);
    #include <colorspace_fragment>
  }
`

/** Rain or snow streaking past the aircraft, which always points down -Z. */
export class Precipitation {
  constructor({ kind, intensity }) {
    this.look = LOOK[kind]
    const drops = Math.round(MAX_DROPS * intensity)
    const positions = new Float32Array(drops * 6)
    const ends = new Float32Array(drops * 2)
    for (let i = 0; i < drops; i++) {
      for (let axis = 0; axis < 3; axis++) {
        positions[i * 6 + axis] = positions[i * 6 + 3 + axis] = Math.random() * 2 * HALF_BOX
      }
      ends[i * 2 + 1] = 1
    }
    this.geometry = new BufferGeometry()
    this.geometry.setAttribute('position', new BufferAttribute(positions, 3))
    this.geometry.setAttribute('end', new BufferAttribute(ends, 1))
    this.travel = new Vector3()
    this.velocity = new Vector3()
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      uniforms: {
        travel: { value: this.travel },
        streak: { value: new Vector3() },
        halfBox: { value: HALF_BOX },
        color: { value: new Color(this.look.color) },
        opacity: { value: this.look.opacity },
      },
    })
    this.object = new LineSegments(this.geometry, this.material)
    this.object.frustumCulled = false
  }

  update({ dt, airspeed, visible }) {
    this.object.visible = visible
    if (!visible) return
    const { fall, streak } = this.look
    this.velocity.set(0, -fall, airspeed * METRES_PER_SECOND_PER_KT)
    this.travel.addScaledVector(this.velocity, dt)
    for (const axis of ['x', 'y', 'z']) this.travel[axis] %= 2 * HALF_BOX
    this.material.uniforms.streak.value
      .copy(this.velocity)
      .setLength(Math.max(MIN_STREAK, this.velocity.length() * streak))
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}

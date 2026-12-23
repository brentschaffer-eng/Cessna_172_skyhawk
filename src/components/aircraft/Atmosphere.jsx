import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Color } from 'three'
import { atmosphereAt } from '../../weather/atmosphere.js'
import { CLOUD_REACH, CloudLayer } from '../../weather/CloudLayer.js'
import { Precipitation } from '../../weather/Precipitation.js'
import { AIRCRAFT_GROUND_Y, DEG, SKY_COLOR, UNITS_PER_NM, fogFarAt, fogNearAt, readPose } from './pose.js'

const CLEAR_SKY = new Color(SKY_COLOR)
const OVERCAST_SKY = new Color('#a3aebb')
const HAZE = new Color('#cfd6de')
const MAX_POLAR_ON_GROUND = Math.PI / 2 - 0.05
/** Clouds are drawn before the aircraft's own transparent parts, such as the propeller disc. */
const CLOUD_RENDER_ORDER = -10

/**
 * Sunlight, sky, haze, clouds and precipitation. Without `weather` it is a clear day.
 * `daylightRef` receives how bright the ground should be, 0..1.
 */
export function Atmosphere({ simRef, origin, weather, daylightRef }) {
  const sunRef = useRef()
  const cloudsRef = useRef()
  const skyRef = useRef()
  const effectsRef = useRef({ layers: [], clouds: [], precipitation: null })
  const driftRef = useRef({ x: 0, y: 0 })
  const scene = useThree((state) => state.scene)

  useEffect(() => {
    driftRef.current = { x: 0, y: 0 }
  }, [origin])

  useEffect(() => {
    if (!weather) return
    const elevation = weather.elevation
    const layers = weather.layers.map((l) => ({ ...l, base: l.base - elevation, top: l.top - elevation }))
    const clouds = layers.map((layer, i) => new CloudLayer(layer, i + 1 + Math.round(Math.abs(origin.lon) * 10)))
    const precipitation = weather.precipitation && new Precipitation(weather.precipitation)
    const group = cloudsRef.current
    for (const cloud of clouds) group.add(cloud.object)
    if (precipitation) scene.add(precipitation.object)
    effectsRef.current = { layers, clouds, precipitation }
    return () => {
      effectsRef.current = { layers: [], clouds: [], precipitation: null }
      for (const cloud of clouds) {
        group.remove(cloud.object)
        cloud.dispose()
      }
      if (precipitation) {
        scene.remove(precipitation.object)
        precipitation.dispose()
      }
    }
  }, [weather, origin, scene])

  useFrame(({ camera, scene, controls }, dt) => {
    const pose = readPose(simRef, origin)
    const { height } = pose
    const { layers, clouds, precipitation } = effectsRef.current

    const drift = driftRef.current
    if (weather?.windKt && weather.windFrom !== null) {
      const step = (weather.windKt / 3600) * UNITS_PER_NM * dt
      drift.x -= Math.sin(weather.windFrom * DEG) * step
      drift.y -= Math.cos(weather.windFrom * DEG) * step
    }
    const place = { x: pose.x * UNITS_PER_NM - drift.x, y: pose.y * UNITS_PER_NM - drift.y }

    let inCloud = 0
    for (const cloud of clouds) inCloud = Math.max(inCloud, cloud.densityAt(place.x, place.y, height))
    const { gloom, haze, fog } = atmosphereAt({
      layers,
      height,
      inCloud,
      visibilityNm: weather?.visibilityNm ?? null,
      clearFog: { near: fogNearAt(height), far: fogFarAt(height) },
    })

    const sky = skyRef.current.copy(CLEAR_SKY).lerp(OVERCAST_SKY, gloom).lerp(HAZE, haze * 0.8)
    scene.fog.color.copy(sky)
    scene.fog.near = fog.near
    scene.fog.far = fog.far
    scene.environmentIntensity = 1 - 0.3 * gloom
    sunRef.current.intensity = 2.6 * (1 - 0.7 * gloom)
    daylightRef.current = 1 - 0.3 * gloom

    const cameraFar = Math.max(fogFarAt(height) * 1.5 + 1000, clouds.length ? CLOUD_REACH : 0)
    if (camera.far !== cameraFar) {
      camera.far = cameraFar
      camera.updateProjectionMatrix()
    }
    // Once airborne the camera can drop below the aircraft, to look up at the cloud.
    if (controls) controls.maxPolarAngle = MAX_POLAR_ON_GROUND + Math.min(0.5, height / 60)

    cloudsRef.current.position.y = AIRCRAFT_GROUND_Y - height
    cloudsRef.current.rotation.z = pose.heading * DEG
    // Whichever layer is further from the camera is drawn first.
    const eye = height + camera.position.y
    const byDistance = [...clouds].sort((a, b) => Math.abs(b.base - eye) - Math.abs(a.base - eye))
    byDistance.forEach((cloud, i) => {
      cloud.object.renderOrder = CLOUD_RENDER_ORDER + i
      cloud.update({ position: place, haze: sky, camera })
    })
    precipitation?.update({ dt, airspeed: pose.airspeed, visible: height * 10 < (layers[0]?.top ?? Infinity) })
  })

  return (
    <>
      <color ref={skyRef} attach="background" args={[SKY_COLOR]} />
      <fog attach="fog" args={[SKY_COLOR, fogNearAt(0), fogFarAt(0)]} />
      <hemisphereLight args={['#dfeaff', '#5a5040', 0.45]} />
      <directionalLight
        ref={sunRef}
        position={[7, 11, 6]}
        intensity={2.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.02}
        shadow-camera-left={-8}
        shadow-camera-right={8}
        shadow-camera-top={8}
        shadow-camera-bottom={-8}
        shadow-camera-near={0.5}
        shadow-camera-far={40}
      />
      <directionalLight position={[-8, 3, -7]} intensity={0.5} color="#9cbcff" />
      <group ref={cloudsRef} rotation={[-Math.PI / 2, 0, 0]} />
    </>
  )
}

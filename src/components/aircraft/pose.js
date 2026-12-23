export const SKY_COLOR = '#6ba3ff'
export const UNITS_PER_NM = 400
// Wheel contact height: the model's tyres touch y = -1.25, and Aircraft lifts it by 0.35.
export const AIRCRAFT_GROUND_Y = -0.9
export const DEG = Math.PI / 180

/**
 * Where the aircraft is right now, for the frame loop. Reads the live simulation state from
 * `simRef` (no React render involved); without one, the aircraft is parked at the origin.
 */
export function readPose(simRef, origin) {
  const s = simRef?.current
  if (!s) return { height: 0, heading: 0, airspeed: 0, x: 0, y: 0, lat: origin.lat, lon: origin.lon }
  return {
    // Scene units above the field: 10 ft of altitude per unit.
    height: Math.max(0, s.altitude - s.runway.elevation) / 10,
    heading: s.heading,
    airspeed: s.airspeed,
    // Nautical miles east and north of the origin.
    x: s.x,
    y: s.y,
    lat: origin.lat + s.y / 60,
    lon: origin.lon + s.x / (60 * Math.cos(origin.lat * DEG)),
  }
}

// Visibility grows with height so the ground stays in view all the way to the horizon. On the
// runway it is about 1.5 nm, enough to see the far end through light haze.
export const fogNearAt = (height) => 80 + 6 * height
export const fogFarAt = (height) => 600 + 20 * height

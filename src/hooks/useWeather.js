import { useEffect, useState } from 'react'
import { fetchWeather } from '../weather/geomet.js'

const REFRESH_MS = 10 * 60 * 1000
const RETRY_MS = 60 * 1000

/**
 * Live weather at an airport, refreshed while the page is open.
 * @returns {{ status: 'off' | 'loading' | 'ready' | 'error', weather: object | null }}
 */
export function useWeather(airport, enabled) {
  const [result, setResult] = useState({ airport: null, weather: null, failed: false })

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer
    const load = async () => {
      let next = REFRESH_MS
      try {
        const weather = await fetchWeather(airport, controller.signal)
        if (controller.signal.aborted) return
        setResult({ airport, weather, failed: false })
      } catch {
        if (controller.signal.aborted) return
        next = RETRY_MS
        // Keep flying in the last good report for this airport if a refresh fails.
        setResult((last) => (last.airport === airport && last.weather ? last : { airport, weather: null, failed: true }))
      }
      timer = setTimeout(load, next)
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [airport, enabled])

  if (!enabled) return { status: 'off', weather: null }
  if (result.airport !== airport) return { status: 'loading', weather: null }
  return { status: result.failed ? 'error' : 'ready', weather: result.weather }
}

import { useEffect, useState } from 'react'

/** A true/false setting remembered between visits. */
export function usePersistedFlag(key, defaultValue) {
  const [value, setValue] = useState(() => {
    try {
      return (localStorage.getItem(key) ?? String(defaultValue)) === 'true'
    } catch {
      return defaultValue
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, String(value))
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts only for this visit.
    }
  }, [key, value])

  return [value, setValue]
}

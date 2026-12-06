import { useSyncExternalStore } from "react"

/**
 * Tracks a CSS media query and re-renders when it flips.
 * Reads `window.matchMedia` on every call so tests can install a fake.
 *
 * @example const isWide = useMediaQuery("(min-width: 1024px)")
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => subscribeToQuery(query, onChange),
    () => window.matchMedia(query).matches,
    () => false
  )
}

function subscribeToQuery(query: string, onChange: () => void): () => void {
  const list = window.matchMedia(query)
  list.addEventListener("change", onChange)
  return () => list.removeEventListener("change", onChange)
}

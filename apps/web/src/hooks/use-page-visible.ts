import { useSyncExternalStore } from "react"

/**
 * Whether the page is on screen (`document.visibilityState`). False when the
 * tab is in the background or the phone locked: the moment to let go of the
 * camera.
 *
 * @example const visible = usePageVisible()
 */
export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
    () => true
  )
}

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

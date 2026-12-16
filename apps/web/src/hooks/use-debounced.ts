import { useEffect, useState } from "react"

const TYPING_PAUSE_MS = 300

/**
 * `text` once it stopped changing for a moment, so a search runs after she
 * pauses instead of on every key.
 *
 * @example const settled = useDebounced(search)
 */
export function useDebounced(text: string): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), TYPING_PAUSE_MS)
    return () => window.clearTimeout(timer)
  }, [text])
  return settled
}

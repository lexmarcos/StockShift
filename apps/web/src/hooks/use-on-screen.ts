import { useLayoutEffect, useRef, type RefObject } from "react"

/**
 * Whether the screen is still there when an answer comes: read `.current`
 * in the answer's callback.
 *
 * A layout effect, because it is undone in the same step that takes the
 * screen away. `useEffect`'s cleanup runs a moment later, and an answer in
 * between would pull her back from the screen she had gone to.
 *
 * @example const onScreen = useOnScreen(); if (!onScreen.current) notify(…)
 */
export function useOnScreen(): RefObject<boolean> {
  const onScreen = useRef(false)
  useLayoutEffect(() => {
    onScreen.current = true
    return () => {
      onScreen.current = false
    }
  }, [])
  return onScreen
}

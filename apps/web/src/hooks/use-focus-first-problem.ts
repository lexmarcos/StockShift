import { useEffect, useRef } from "react"

/**
 * After an attempt to go on with problems (`attempt` counts the tries),
 * the first field marked invalid inside the returned container gets the
 * focus. Nothing before the first attempt.
 *
 * @example const form = useFocusFirstProblem(attempt); <div ref={form}>…</div>
 */
export function useFocusFirstProblem<T extends HTMLElement = HTMLDivElement>(
  attempt: number
) {
  const container = useRef<T>(null)
  useEffect(() => {
    if (attempt === 0) return
    container.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus()
  }, [attempt])
  return container
}

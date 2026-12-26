import { useEffect, useRef } from "react"

/**
 * After an attempt to go on with problems (`attempt` counts the tries),
 * the first field marked invalid inside the returned container gets the
 * focus, and so comes into view; a problem that isn't a field's (nothing
 * read yet) counts with `data-problem` and `tabIndex={-1}`. Nothing before
 * the first attempt.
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
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-problem]')
      ?.focus()
  }, [attempt])
  return container
}

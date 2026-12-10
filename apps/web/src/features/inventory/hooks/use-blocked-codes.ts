import { useCallback, useState } from "react"

/**
 * Which codes of a list of labels can't leave (each `BatchUnitRow` reports
 * its own), so the list's button waits until they're taken out.
 *
 * @example const blocked = useBlockedCodes(); <BatchUnitRow onBlock={blocked.mark} … />
 */
export function useBlockedCodes() {
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(new Set())
  const mark = useCallback((code: string, isBlocked: boolean) => {
    setBlocked((set) => {
      if (set.has(code) === isBlocked) return set
      const next = new Set(set)
      if (isBlocked) next.add(code)
      else next.delete(code)
      return next
    })
  }, [])
  const forget = useCallback((code: string) => mark(code, false), [mark])
  /** How many of `codes` are blocked now. */
  const countIn = (codes: readonly string[]) =>
    codes.filter((code) => blocked.has(code)).length
  return { mark, forget, countIn }
}

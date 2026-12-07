/** Router state that prefills the login e-mail (set by signup's 409 link). */
export type LoginPrefill = { email: string }

/**
 * The e-mail to prefill from `location.state`, if it has the right shape.
 * Router state is untyped (it survives reloads), so it is checked here.
 *
 * @example readLoginPrefill(location.state) // "ana@acme.com" | undefined
 */
export function readLoginPrefill(state: unknown): string | undefined {
  if (typeof state !== "object" || state === null || !("email" in state))
    return undefined
  return typeof state.email === "string" ? state.email : undefined
}

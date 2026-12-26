import type { MouseEvent } from "react"
import { useLocation, useNavigate } from "react-router"

/** The page a back link leads to, and its name on the link. */
export type WayBack = { to: string; label: string }

type CameFromState = { cameFrom: WayBack }

/**
 * The page a visit came from, read from its router state; null when it
 * came from nowhere we know (a typed address, the tab bar).
 *
 * @example cameFrom(location.state) // { to: "/relatorios/fiado?lojas=todas", label: "Fiado" }
 */
export function cameFrom(state: unknown): WayBack | null {
  if (typeof state !== "object" || state === null || !("cameFrom" in state))
    return null
  const from = state.cameFrom
  if (typeof from !== "object" || from === null) return null
  if (!("to" in from) || !("label" in from)) return null
  const { to, label } = from
  if (typeof to !== "string" || typeof label !== "string") return null
  return { to, label }
}

/**
 * Router state for a link out of this page, so the next page's back link
 * returns here, with the filters as they are, instead of to the page above
 * it. `label` is this page's name on that link.
 *
 * @example <Link to={paths.sales.customer.getHref(id)} state={useComingFrom("Fiado")}>
 */
export function useComingFrom(label: string): CameFromState {
  const { pathname, search } = useLocation()
  return { cameFrom: { to: `${pathname}${search}`, label } }
}

/**
 * Where a page's back link goes: the page this visit came from when the
 * link that opened it said so (`useComingFrom`), else `above`. Coming back
 * is a step back in the history, not a new visit: the browser returns the
 * list to the row she tapped. `onClick` does that for a plain tap; opening
 * in a new tab stays the link's own.
 *
 * @example const { to, label, onClick } = useWayBack({ to: "/estoque", label: "Estoque" })
 */
export function useWayBack(above: WayBack) {
  const state: unknown = useLocation().state
  const navigate = useNavigate()
  const origin = cameFrom(state)
  const goBack = () => void (origin ? navigate(-1) : navigate(above.to))
  const onClick = (event: MouseEvent) => {
    const newTab =
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
    if (!origin || newTab || event.button !== 0) return
    event.preventDefault()
    goBack()
  }
  return { ...(origin ?? above), goBack, onClick }
}

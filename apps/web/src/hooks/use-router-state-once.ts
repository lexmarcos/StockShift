import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router"

import { cameFrom } from "@/hooks/use-way-back"

/**
 * What this visit's router state asks for (`read` turns the raw state into
 * it, null = nothing), read once: the state is then cleared (replace), since
 * the browser keeps it through a reload and the request must act only that
 * once ("Imprimir etiquetas" right after recording, the entry's scanner
 * right after "Dar entrada"). Where the visit came from stays: the back link
 * needs it for as long as the page is open.
 *
 * @example const printNow = useRouterStateOnce((state) => (wantsPrintNow(state) ? true : null)) === true
 */
export function useRouterStateOnce<T>(read: (state: unknown) => T | null) {
  const location = useLocation()
  const navigate = useNavigate()
  const [asked] = useState(() => read(location.state))
  const pending = read(location.state) !== null
  const { pathname, search } = location
  const state: unknown = location.state
  useEffect(() => {
    if (!pending) return
    const origin = cameFrom(state)
    void navigate(
      { pathname, search },
      { replace: true, state: origin && { cameFrom: origin } }
    )
  }, [pending, pathname, search, state, navigate])
  return asked
}

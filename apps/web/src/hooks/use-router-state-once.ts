import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router"

/**
 * What this visit's router state asks for (`read` turns the raw state into
 * it, null = nothing), read once: the state is then cleared (replace), since
 * the browser keeps it through a reload and the request must act only that
 * once ("Imprimir etiquetas" right after recording, the entry's scanner
 * right after "Dar entrada").
 *
 * @example const printNow = useRouterStateOnce((state) => (wantsPrintNow(state) ? true : null)) === true
 */
export function useRouterStateOnce<T>(read: (state: unknown) => T | null) {
  const location = useLocation()
  const navigate = useNavigate()
  const [asked] = useState(() => read(location.state))
  const pending = read(location.state) !== null
  const { pathname, search } = location
  useEffect(() => {
    if (pending)
      void navigate({ pathname, search }, { replace: true, state: null })
  }, [pending, pathname, search, navigate])
  return asked
}

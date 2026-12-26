import { useLayoutEffect, useRef } from "react"
import { NavigationType, useLocation, useNavigationType } from "react-router"

/**
 * A page opened by a link starts at its top. The router changes the page
 * without a load, so the browser would keep the scroll of the page before
 * (a customer opened from the end of a list showed without their name).
 * Only another path counts: a filter changes the address in place, and
 * going back is left to the browser, which returns to where she was.
 *
 * @example function Root() { useOpenAtTop(); return <Outlet /> }
 */
export function useOpenAtTop(): void {
  const { pathname } = useLocation()
  const how = useNavigationType()
  const shown = useRef(pathname)
  useLayoutEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    if (how !== NavigationType.Pop) window.scrollTo(0, 0)
  }, [pathname, how])
}

import { useRouteError } from "react-router"

import { FullScreenError } from "@/components/feedback/full-screen-status"

/**
 * Last line of defense for a route that throws while loading or rendering
 * (e.g. its lazy chunk failed after a deploy): reloading fixes both.
 */
export function RouteError() {
  const error = useRouteError()
  console.error("route failed", error)
  return (
    <FullScreenError
      message="Esta tela não abriu. Recarregue a página para tentar de novo."
      onRetry={() => window.location.reload()}
    />
  )
}

import { useEffect, useState } from "react"
import { useLocation, useNavigate, useParams } from "react-router"

import { EntryDetailScreen } from "@/features/inventory/components/entry-detail-screen"
import { wantsPrintNow } from "@/features/inventory/utils/labels"

/**
 * Whether this visit comes straight from "Registrar entrada": read once,
 * then the router state is cleared (replace), since the browser keeps it
 * through a reload and the overlay must open only that once.
 */
function usePrintNowOnce(): boolean {
  const location = useLocation()
  const navigate = useNavigate()
  const [printNow] = useState(() => wantsPrintNow(location.state))
  const pending = wantsPrintNow(location.state)
  const { pathname, search } = location
  useEffect(() => {
    if (pending)
      void navigate({ pathname, search }, { replace: true, state: null })
  }, [pending, pathname, search, navigate])
  return printNow
}

// A recorded entry, with "Imprimir etiquetas" for its units (opened by
// itself right after recording, and any time later to reprint).
export default function EntryRoute() {
  const { entryId = "" } = useParams()
  return <EntryDetailScreen entryId={entryId} printNow={usePrintNowOnce()} />
}

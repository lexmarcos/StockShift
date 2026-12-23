import { useParams } from "react-router"

import { EntryDetailScreen } from "@/features/inventory/components/entry-detail-screen"
import { wantsPrintNow } from "@/features/inventory/utils/labels"
import { useRouterStateOnce } from "@/hooks/use-router-state-once"

/** Whether this visit comes straight from "Registrar entrada" (read once). */
function usePrintNowOnce(): boolean {
  return (
    useRouterStateOnce((state) => (wantsPrintNow(state) ? true : null)) === true
  )
}

// A recorded entry, with "Imprimir etiquetas" for its units (opened by
// itself right after recording, and any time later to reprint).
export default function EntryRoute() {
  const { entryId = "" } = useParams()
  return <EntryDetailScreen entryId={entryId} printNow={usePrintNowOnce()} />
}

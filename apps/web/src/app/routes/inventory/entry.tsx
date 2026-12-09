import { useParams } from "react-router"

import { EntryDetailScreen } from "@/features/inventory/components/entry-detail-screen"

// A recorded entry, with "Imprimir etiquetas" for its units (right after
// recording, and any time later to reprint).
export default function EntryRoute() {
  const { entryId = "" } = useParams()
  return <EntryDetailScreen entryId={entryId} />
}

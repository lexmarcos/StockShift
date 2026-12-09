import { useParams } from "react-router"

import { EntryDetailScreen } from "@/features/inventory/components/entry-detail-screen"

import { PrintLabels } from "./labels-slot"

// A recorded entry; "Imprimir etiquetas" comes from the LABELS SLOT.
export default function EntryRoute() {
  const { entryId = "" } = useParams()
  return (
    <EntryDetailScreen
      entryId={entryId}
      renderPrintLabels={(labels) => <PrintLabels labels={labels} />}
    />
  )
}

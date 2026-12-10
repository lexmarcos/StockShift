import { useParams } from "react-router"

import { TransferDetailScreen } from "@/features/inventory/components/transfer-detail-screen"

// One transfer: read by both sides; received and completed at the
// destination with stock.manage.
export default function TransferRoute() {
  const { transferId = "" } = useParams()
  return <TransferDetailScreen transferId={transferId} />
}

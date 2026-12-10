import { useParams } from "react-router"

import { SaleDetailScreen } from "@/features/sales/components/sale-detail-screen"
import { RequirePermission, SALES_READERS } from "@/lib/authorization"

// One sale: read with either sales permission; cancelled with sales.cancel.
export default function SaleRoute() {
  const { saleId = "" } = useParams()
  return (
    <RequirePermission permission={SALES_READERS}>
      <SaleDetailScreen saleId={saleId} />
    </RequirePermission>
  )
}

import { useParams } from "react-router"

import { CustomerDetailScreen } from "@/features/sales/components/customer-detail-screen"
import { RequirePermission, SALES_READERS } from "@/lib/authorization"

// One customer and their purchases: read with either sales permission;
// edited and archived with sales.create.
export default function CustomerRoute() {
  const { customerId = "" } = useParams()
  return (
    <RequirePermission permission={SALES_READERS}>
      <CustomerDetailScreen customerId={customerId} />
    </RequirePermission>
  )
}

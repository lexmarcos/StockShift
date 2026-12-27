import { useParams } from "react-router"

import { RecordOldDebtScreen } from "@/features/sales/components/record-old-debt-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Registrar dívida antiga" on one customer: sales.cancel.
export default function RecordOldDebtRoute() {
  const { customerId = "" } = useParams()
  return (
    <RequirePermission permission={PERMISSIONS.salesCancel}>
      <RecordOldDebtScreen key={customerId} customerId={customerId} />
    </RequirePermission>
  )
}

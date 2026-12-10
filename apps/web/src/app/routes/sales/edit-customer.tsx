import { useParams } from "react-router"

import { EditCustomerScreen } from "@/features/sales/components/customer-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Editar cliente": sales.create.
export default function EditCustomerRoute() {
  const { customerId = "" } = useParams()
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <EditCustomerScreen customerId={customerId} />
    </RequirePermission>
  )
}

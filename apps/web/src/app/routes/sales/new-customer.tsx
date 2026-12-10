import { NewCustomerScreen } from "@/features/sales/components/customer-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Novo cliente": sales.create (who sells registers customers).
export default function NewCustomerRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <NewCustomerScreen />
    </RequirePermission>
  )
}

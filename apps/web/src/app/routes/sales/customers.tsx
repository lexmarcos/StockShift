import { CustomersScreen } from "@/features/sales/components/customers-screen"
import { RequirePermission, SALES_READERS } from "@/lib/authorization"

// "Clientes": company-wide, read with either sales permission; "Novo
// cliente" needs sales.create.
export default function CustomersRoute() {
  return (
    <RequirePermission permission={SALES_READERS}>
      <CustomersScreen />
    </RequirePermission>
  )
}

import { ImportCardScreen } from "@/features/sales/components/import-card-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Importar ficha": sales.cancel, like every old debt (it creates what
// someone owes); registering a new customer on the way takes sales.create.
export default function ImportCardRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.salesCancel}>
      <ImportCardScreen />
    </RequirePermission>
  )
}

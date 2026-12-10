import { NewTransferScreen } from "@/features/inventory/components/new-transfer-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Nova transferência": needs stock.manage.
export default function NewTransferRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <NewTransferScreen />
    </RequirePermission>
  )
}

import { BatchWriteOffScreen } from "@/features/inventory/components/batch-write-off-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Dar baixa em várias": needs stock.manage.
export default function WriteOffRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <BatchWriteOffScreen />
    </RequirePermission>
  )
}

import { BatchWriteOffScreen } from "@/features/inventory/components/batch-write-off-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Dar baixa em várias": needs stock.manage. Not keyed by the current store
// like the entry and the transfer (their drafts are saved, its list isn't):
// the screen moves an empty list to a new current store itself.
export default function WriteOffRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <BatchWriteOffScreen />
    </RequirePermission>
  )
}

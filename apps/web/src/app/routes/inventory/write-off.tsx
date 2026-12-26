import { BatchWriteOffScreen } from "@/features/inventory/components/batch-write-off-screen"
import { expiredWriteOffStore } from "@/features/inventory/utils/expired-write-off"
import { useRouterStateOnce } from "@/hooks/use-router-state-once"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Dar baixa em várias": needs stock.manage. Not keyed by the current store
// like the entry and the transfer (their drafts are saved, its list isn't):
// the screen moves an empty list to a new current store itself. "Vencendo"
// asks for a store's expired units through router state, read once.
export default function WriteOffRoute() {
  const expiredIn = useRouterStateOnce(expiredWriteOffStore)
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <BatchWriteOffScreen expiredIn={expiredIn} />
    </RequirePermission>
  )
}

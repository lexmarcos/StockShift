import { NewTransferScreen } from "@/features/inventory/components/new-transfer-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"

// "Nova transferência": needs stock.manage. Keyed by the current store:
// switching it moves a transfer with nothing read yet to the new store
// (one with units keeps its origin, see `startTransferFrom`).
export default function NewTransferRoute() {
  const { store } = useCurrentStore()
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <NewTransferScreen key={store?.id ?? "none"} />
    </RequirePermission>
  )
}

import { NewSaleScreen } from "@/features/sales/components/new-sale-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"

// "Nova venda": needs sales.create. Keyed by the current store: switching
// it moves a sale with nothing read yet to the new store (one with units
// keeps its store, see `startSaleIn`).
export default function NewSaleRoute() {
  const { store } = useCurrentStore()
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <NewSaleScreen key={store?.id ?? "none"} />
    </RequirePermission>
  )
}

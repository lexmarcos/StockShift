import { EntryScreen } from "@/features/inventory/components/entry-screen"
import { entryScanOnOpen } from "@/features/inventory/utils/entry-scan-state"
import { useRouterStateOnce } from "@/hooks/use-router-state-once"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"

import { useCatalogLookup } from "./use-catalog-lookup"

// "Dar entrada": needs stock.manage; the catalog answers barcode and name
// lookups (composed here, features don't import each other). Keyed by the
// current store: switching it moves an entry without lines to the new
// store (one with lines keeps its store, see `startEntryIn`). A "Dar
// entrada" button or a product registered from under the camera asks for
// the scanner through router state, read once.
export default function NewEntryRoute() {
  const catalog = useCatalogLookup()
  const { store } = useCurrentStore()
  const scanOnOpen = useRouterStateOnce(entryScanOnOpen)
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <EntryScreen
        key={store?.id ?? "none"}
        catalog={catalog}
        scanOnOpen={scanOnOpen}
      />
    </RequirePermission>
  )
}

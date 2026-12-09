import { EntryScreen } from "@/features/inventory/components/entry-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

import { useCatalogLookup } from "./use-catalog-lookup"

// "Dar entrada": needs stock.manage; the catalog answers barcode and name
// lookups (composed here, features don't import each other).
export default function NewEntryRoute() {
  const catalog = useCatalogLookup()
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <EntryScreen catalog={catalog} />
    </RequirePermission>
  )
}

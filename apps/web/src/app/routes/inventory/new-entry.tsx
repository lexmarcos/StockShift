import { useMemo } from "react"

import { EntryScreen } from "@/features/inventory/components/entry-screen"
import { useUser } from "@/lib/auth"
import {
  hasPermission,
  PERMISSIONS,
  RequirePermission,
} from "@/lib/authorization"

import { catalogLookup } from "./catalog-lookup"

// "Dar entrada": needs stock.manage; the catalog answers barcode and name
// lookups (composed here, features don't import each other).
export default function NewEntryRoute() {
  const user = useUser()
  const canManageCatalog = hasPermission(user, PERMISSIONS.catalogManage)
  const catalog = useMemo(
    () => catalogLookup(canManageCatalog),
    [canManageCatalog]
  )
  return (
    <RequirePermission permission={PERMISSIONS.stockManage}>
      <EntryScreen catalog={catalog} />
    </RequirePermission>
  )
}

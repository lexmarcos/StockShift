import { useMemo } from "react"

import type { CatalogLookup } from "@/features/inventory/catalog-lookup"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"

import { catalogLookup } from "./catalog-lookup"

/**
 * The catalog lookup for this person (stable across renders).
 *
 * @example const catalog = useCatalogLookup()
 */
export function useCatalogLookup(): CatalogLookup {
  const canManageCatalog = hasPermission(useUser(), PERMISSIONS.catalogManage)
  return useMemo(() => catalogLookup(canManageCatalog), [canManageCatalog])
}

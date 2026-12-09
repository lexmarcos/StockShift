import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"

/**
 * Whether the person may create, edit or archive in the catalog. UX only:
 * readers don't see write actions; the API enforces `catalog.manage`.
 *
 * @example const canManage = useCanManageCatalog()
 */
export function useCanManageCatalog(): boolean {
  return hasPermission(useUser(), PERMISSIONS.catalogManage)
}

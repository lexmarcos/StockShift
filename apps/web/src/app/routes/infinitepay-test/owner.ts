import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { MeResponse } from "@/types/api"

/**
 * Whether to offer the test: `/auth/me` names no role, but the owner is who
 * holds every permission (UX only, nothing here reaches the API).
 *
 * @example ownsCompany(user) && <Link to={paths.account.infinitePayTest.getHref()} />
 */
export function ownsCompany(user: Pick<MeResponse, "permissions">): boolean {
  return Object.values(PERMISSIONS).every((code) => hasPermission(user, code))
}

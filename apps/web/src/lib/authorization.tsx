import type { ReactNode } from "react"

import { NoAccess } from "@/components/feedback/no-access"
import { Page } from "@/components/layouts/page"
import { useUser } from "@/lib/auth"
import type { MeResponse } from "@/types/api"

// Client-side permission checks are UX only: they hide what the person
// can't use. The Rust API enforces every rule (CLAUDE.md "Routing, auth").

/** Permission codes the web app checks (the API's catalog, `GET /permissions`). */
export const PERMISSIONS = {
  usersManage: "users.manage",
  rolesManage: "roles.manage",
  catalogManage: "catalog.manage",
  /** Create, rename, archive stores; their members and prices. */
  storesManage: "stores.manage",
  /** Entries and write-offs (phase B: transfers, counts). */
  stockManage: "stock.manage",
} as const

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]

/**
 * Whether `user` holds `permission` (the owner's list has every one).
 *
 * @example hasPermission(user, PERMISSIONS.usersManage)
 */
export function hasPermission(
  user: Pick<MeResponse, "permissions">,
  permission: PermissionCode
): boolean {
  return user.permissions.includes(permission)
}

/**
 * Renders `children` only for someone holding `permission`; anyone else who
 * reaches the page (typed address, old link) sees why not and a way back.
 *
 * @example <RequirePermission permission={PERMISSIONS.usersManage}><UsersScreen /></RequirePermission>
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: PermissionCode
  children: ReactNode
}) {
  const user = useUser()
  if (!hasPermission(user, permission)) {
    return (
      <Page title="Sem acesso">
        <NoAccess />
      </Page>
    )
  }
  return children
}

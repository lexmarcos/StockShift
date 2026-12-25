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
  /** Sell, read the sales of her stores, create and edit customers. */
  salesCreate: "sales.create",
  /** Cancel a whole sale (and refund it); also reads sales and customers. */
  salesCancel: "sales.cancel",
  /** See costs and profit: the API sends them as `null` without it. */
  costsView: "costs.view",
  /** Change the company's settings (Conta › Configurações). */
  settingsManage: "settings.manage",
  /** Read the reports and the summary on "Início"; costs and profit in them still take `costs.view`. */
  reportsView: "reports.view",
} as const

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]

/** Who reads sales and customers: either sales permission (the API's `AnyOf`). */
export const SALES_READERS: readonly PermissionCode[] = [
  PERMISSIONS.salesCreate,
  PERMISSIONS.salesCancel,
]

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
 * Whether `user` holds at least one of `permissions`.
 *
 * @example hasAnyPermission(user, SALES_READERS)
 */
export function hasAnyPermission(
  user: Pick<MeResponse, "permissions">,
  permissions: readonly PermissionCode[]
): boolean {
  return permissions.some((permission) => hasPermission(user, permission))
}

/**
 * Renders `children` only for someone holding `permission` (or, given a
 * list, any one of them); anyone else who reaches the page (typed address,
 * old link) sees why not and a way back.
 *
 * @example <RequirePermission permission={PERMISSIONS.usersManage}><UsersScreen /></RequirePermission>
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: PermissionCode | readonly PermissionCode[]
  children: ReactNode
}) {
  const user = useUser()
  const allowed =
    typeof permission === "string"
      ? hasPermission(user, permission)
      : hasAnyPermission(user, permission)
  if (!allowed) {
    return (
      <Page title="Sem acesso">
        <NoAccess />
      </Page>
    )
  }
  return children
}

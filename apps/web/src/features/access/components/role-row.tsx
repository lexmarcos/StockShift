import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import type { RoleView } from "@/types/api"

import { rolePermissionSummary, userCountLabel } from "../utils/role-choices"
import { isDefaultRole } from "../utils/role-kinds"

/**
 * One role: name ("Padrão" for the ones every company starts with), what it
 * allows and how many hold it. No menu when there's nothing to do (owner).
 *
 * @example <RoleRow role={role} actions={actions} />
 */
export function RoleRow({
  role,
  actions,
}: {
  role: RoleView
  actions: readonly MenuAction[]
}) {
  return (
    <li className="flex min-h-16 items-start gap-3 border-b px-4 py-3 last:border-b-0 md:items-center">
      <div className="grid min-w-0 flex-1 gap-1 md:grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_8rem] md:items-center md:gap-4">
        <p className="text-base font-medium break-words">
          {role.name}
          {isDefaultRole(role) && (
            <span className="font-normal text-muted-foreground"> · Padrão</span>
          )}
        </p>
        <p className="text-sm">{rolePermissionSummary(role)}</p>
        <p className="text-sm text-muted-foreground">
          {userCountLabel(role.user_count)}
        </p>
      </div>
      {actions.length > 0 ? (
        <ActionMenu label={`Ações do papel ${role.name}`} actions={actions} />
      ) : (
        // Keeps the columns aligned with the rows that have a menu.
        <span aria-hidden className="size-9 shrink-0 pointer-coarse:size-11" />
      )}
    </li>
  )
}

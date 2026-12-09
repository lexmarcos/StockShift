import {
  CheckmarkCircle02Icon,
  UserBlock01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import type { UserView } from "@/types/api"

type UserRowProps = {
  user: UserView
  isSelf: boolean
  /** Disabling/enabling this user is in flight. */
  pending: boolean
  actions: readonly MenuAction[]
}

/** "Dono, Gerente", or "Sem papel". */
function rolesLabel(user: UserView): string {
  if (user.roles.length === 0) return "Sem papel"
  return user.roles.map((role) => role.name).join(", ")
}

/**
 * Text + icon, never color alone (CLAUDE.md "Accessibility").
 *
 * @example <UserStatus user={user} pending={false} />
 */
function UserStatus({ user, pending }: { user: UserView; pending: boolean }) {
  if (pending) {
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        {user.status === "active" ? "Desativando" : "Reativando"}
      </span>
    )
  }
  const active = user.status === "active"
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-sm",
        active ? "text-muted-foreground" : "font-medium text-foreground"
      )}
    >
      <HugeiconsIcon
        icon={active ? CheckmarkCircle02Icon : UserBlock01Icon}
        className="size-4"
        aria-hidden
      />
      {active ? "Ativo" : "Desativado"}
    </span>
  )
}

/**
 * One user: name and e-mail, roles, status and the row's actions. Stacked on
 * phones; columns from `md`.
 *
 * @example <UserRow user={user} isSelf={false} pending={false} actions={actions} />
 */
export function UserRow({ user, isSelf, pending, actions }: UserRowProps) {
  return (
    <li className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0 md:items-center">
      <div className="grid min-w-0 flex-1 gap-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_8rem] md:items-center md:gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="truncate text-base font-medium">
            {user.display_name}
            {isSelf && (
              <span className="font-normal text-muted-foreground"> (você)</span>
            )}
          </p>
          <p className="truncate text-sm text-muted-foreground">{user.email}</p>
        </div>
        <p className="truncate text-sm">{rolesLabel(user)}</p>
        <div className="flex flex-col gap-0.5">
          <UserStatus user={user} pending={pending} />
          {user.must_change_password && user.status === "active" && (
            <span className="text-sm text-muted-foreground">
              Senha temporária
            </span>
          )}
        </div>
      </div>
      <ActionMenu label={`Ações de ${user.display_name}`} actions={actions} />
    </li>
  )
}

import {
  Key01Icon,
  PencilEdit01Icon,
  UserAdd01Icon,
  UserBlock01Icon,
  UserCheck01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import type { MenuAction } from "@/components/action-menu/action-menu"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import type { RoleView, UserView } from "@/types/api"

import { useRoles } from "../api/get-roles"
import { useUsers } from "../api/get-users"
import { useToggleAccess } from "../hooks/use-toggle-access"
import { accessErrorMessage } from "../utils/describe-access-error"
import type { UserEditExtra } from "./user-edit-extra"
import {
  CreateUserOverlay,
  EditUserOverlay,
  ResetPasswordOverlay,
} from "./user-overlays"
import { UserRow } from "./user-row"

/** The overlay task in progress; one at a time (CLAUDE.md "Overlays"). */
type UserTask =
  | { kind: "create" }
  | { kind: "edit"; user: UserView }
  | { kind: "reset"; user: UserView }

/**
 * The row's actions. Your own row has no "Desativar" or "Gerar nova senha":
 * the API refuses both on yourself (change your password in Conta instead).
 *
 * @example userActions(user, { isSelf: false, start, toggle })
 */
export function userActions(
  user: UserView,
  handlers: {
    isSelf: boolean
    start: (task: UserTask) => void
    toggle: (user: UserView) => void
  }
): MenuAction[] {
  const edit: MenuAction = {
    id: "edit",
    label: "Editar",
    icon: PencilEdit01Icon,
    onSelect: () => handlers.start({ kind: "edit", user }),
  }
  if (handlers.isSelf) return [edit]
  const active = user.status === "active"
  return [
    edit,
    {
      id: "reset",
      label: "Gerar nova senha",
      icon: Key01Icon,
      onSelect: () => handlers.start({ kind: "reset", user }),
    },
    {
      id: "access",
      label: active ? "Desativar acesso" : "Reativar acesso",
      icon: active ? UserBlock01Icon : UserCheck01Icon,
      destructive: active,
      onSelect: () => handlers.toggle(user),
    },
  ]
}

/**
 * "Novo usuário": below `lg` it sits at the bottom, above the tab bar.
 *
 * @example <NewUserButton onClick={() => start({ kind: "create" })} />
 */
export function NewUserButton({ onClick }: { onClick: () => void }) {
  return (
    <Button size="lg" onClick={onClick}>
      <HugeiconsIcon
        icon={UserAdd01Icon}
        data-icon="inline-start"
        aria-hidden
      />
      Novo usuário
    </Button>
  )
}

function UsersList({
  selfId,
  start,
}: {
  selfId: string
  start: (task: UserTask) => void
}) {
  const users = useUsers()
  const { toggle, pendingId } = useToggleAccess()
  if (users.isPending) return <ListSkeleton label="Carregando usuários" />
  if (users.isError)
    return (
      <ListFailure
        error={users.error}
        onRetry={() => void users.refetch()}
        describe={accessErrorMessage}
      />
    )
  return (
    <ul className="flex flex-col overflow-hidden rounded-2xl border">
      {users.data.map((user) => {
        const isSelf = user.id === selfId
        return (
          <UserRow
            key={user.id}
            user={user}
            isSelf={isSelf}
            pending={pendingId === user.id}
            actions={userActions(user, { isSelf, start, toggle })}
          />
        )
      })}
    </ul>
  )
}

/**
 * The company's users, with create, edit, disable/enable and new temporary
 * password. Needs `users.manage` (the route checks it; the API enforces it).
 * `userEditExtra` adds another feature's section to "Editar" (composed in
 * `app/routes`).
 *
 * @example <UsersScreen userEditExtra={storesSection} />
 */
export function UsersScreen({
  userEditExtra,
}: { userEditExtra?: UserEditExtra } = {}) {
  const me = useUser()
  const roles = useRoles()
  const { task, key, start, overlay } = useOverlayTask<UserTask>()
  const roleList: readonly RoleView[] = roles.data ?? []
  return (
    <Page
      title="Usuários"
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
      primaryAction={
        <NewUserButton onClick={() => start({ kind: "create" })} />
      }
    >
      <UsersList selfId={me.user_id} start={start} />
      {task?.kind === "create" && (
        <CreateUserOverlay key={key} {...overlay} roles={roleList} />
      )}
      {task?.kind === "edit" && (
        <EditUserOverlay
          key={key}
          {...overlay}
          user={task.user}
          isSelf={task.user.id === me.user_id}
          roles={roleList}
          extra={userEditExtra}
        />
      )}
      {task?.kind === "reset" && (
        <ResetPasswordOverlay key={key} {...overlay} user={task.user} />
      )}
    </Page>
  )
}

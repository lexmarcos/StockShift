import {
  Delete02Icon,
  PencilEdit01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import type { MenuAction } from "@/components/action-menu/action-menu"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { RoleView } from "@/types/api"

import { useRoles } from "../api/get-roles"
import { accessErrorMessage } from "../utils/describe-access-error"
import { isDefaultRole, isOwnerRole } from "../utils/role-kinds"
import { DeleteRoleOverlay, RoleFormOverlay } from "./role-overlays"
import { RoleRow } from "./role-row"

type RoleTask =
  | { kind: "create" }
  | { kind: "edit"; role: RoleView }
  | { kind: "delete"; role: RoleView }

/**
 * The row's actions: none for the owner role (read-only), "Editar" for
 * default roles (never deleted), "Editar" and "Apagar" for custom ones.
 *
 * @example roleActions(role, start)
 */
export function roleActions(
  role: RoleView,
  start: (task: RoleTask) => void
): MenuAction[] {
  if (isOwnerRole(role)) return []
  const edit: MenuAction = {
    id: "edit",
    label: "Editar",
    icon: PencilEdit01Icon,
    onSelect: () => start({ kind: "edit", role }),
  }
  if (isDefaultRole(role)) return [edit]
  return [
    edit,
    {
      id: "delete",
      label: "Apagar",
      icon: Delete02Icon,
      destructive: true,
      onSelect: () => start({ kind: "delete", role }),
    },
  ]
}

function RolesList({ start }: { start: (task: RoleTask) => void }) {
  const roles = useRoles()
  if (roles.isPending) return <ListSkeleton label="Carregando papéis" />
  if (roles.isError)
    return (
      <ListFailure
        error={roles.error}
        onRetry={() => void roles.refetch()}
        describe={accessErrorMessage}
      />
    )
  return (
    <ul className="flex flex-col overflow-hidden rounded-2xl border">
      {roles.data.map((role) => (
        <RoleRow key={role.id} role={role} actions={roleActions(role, start)} />
      ))}
    </ul>
  )
}

/**
 * The company's roles and what each allows. Needs `roles.manage` (checked
 * by the route; the API enforces it).
 *
 * @example <RolesScreen />
 */
export function RolesScreen() {
  const { task, key, start, overlay } = useOverlayTask<RoleTask>()
  return (
    <Page
      title="Papéis"
      description="Cada pessoa pode ter vários papéis e soma as permissões deles."
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
      primaryAction={
        <Button size="lg" onClick={() => start({ kind: "create" })}>
          <HugeiconsIcon
            icon={PlusSignIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Novo papel
        </Button>
      }
    >
      <RolesList start={start} />
      {task?.kind === "create" && <RoleFormOverlay key={key} {...overlay} />}
      {task?.kind === "edit" && (
        <RoleFormOverlay key={key} {...overlay} role={task.role} />
      )}
      {task?.kind === "delete" && (
        <DeleteRoleOverlay key={key} {...overlay} role={task.role} />
      )}
    </Page>
  )
}

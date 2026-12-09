import type { Choice } from "@/components/form/choice-list"
import type { RoleView } from "@/types/api"

import { permissionLabel } from "./permission-labels"
import { isOwnerRole } from "./role-kinds"

/**
 * What a role allows, in one line: "Gerenciar usuários, Gerenciar papéis".
 *
 * @example rolePermissionSummary(role) // "Nenhuma permissão"
 */
export function rolePermissionSummary(
  role: Pick<RoleView, "permissions" | "system_key">
): string {
  if (isOwnerRole(role)) return "Dono tem todas as permissões"
  if (role.permissions.length === 0) return "Nenhuma permissão"
  return role.permissions.map(permissionLabel).join(", ")
}

/**
 * The company's roles as checkboxes for a user's form.
 *
 * @example <ChoiceList choices={roleChoices(roles)} … />
 */
export function roleChoices(roles: readonly RoleView[]): Choice[] {
  return roles.map((role) => ({
    value: role.id,
    label: role.name,
    description: rolePermissionSummary(role),
  }))
}

/**
 * "1 usuário", "3 usuários", "Nenhum usuário".
 *
 * @example userCountLabel(2) // "2 usuários"
 */
export function userCountLabel(count: number): string {
  if (count === 0) return "Nenhum usuário"
  return count === 1 ? "1 usuário" : `${count} usuários`
}

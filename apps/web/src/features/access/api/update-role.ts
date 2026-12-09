import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { RoleView, UpdateRoleRequest } from "@/types/api"

import type { RoleInput } from "./create-role"
import { roleViewSchema } from "./get-roles"
import { invalidateAccess } from "./invalidate-access"

/**
 * Only what changed (each field is checked against your permissions);
 * null = nothing to send. Permission order doesn't matter.
 *
 * @example roleChanges(role, { name: "Conferente", permissions: [] })
 */
export function roleChanges(
  role: Pick<RoleView, "name" | "permissions">,
  input: RoleInput
): UpdateRoleRequest | null {
  const changes: UpdateRoleRequest = {}
  if (input.name !== role.name) changes.name = input.name
  const before = new Set(role.permissions)
  const after = new Set(input.permissions)
  const same =
    before.size === after.size && [...after].every((code) => before.has(code))
  if (!same) changes.permissions = input.permissions
  return Object.keys(changes).length === 0 ? null : changes
}

/**
 * `PATCH /roles/{id}`.
 *
 * @example await updateRole(id, { permissions: ["users.manage"] })
 */
export function updateRole(
  id: string,
  changes: UpdateRoleRequest
): Promise<RoleView> {
  return api.patch(`/roles/${encodeURIComponent(id)}`, changes, roleViewSchema)
}

/**
 * Also reloads the logged-in user: editing a role they hold changes their
 * own permissions (and the navigation).
 *
 * @example useUpdateRole().mutate({ id, changes })
 */
export function useUpdateRole({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (role: RoleView) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateRoleRequest }) =>
      updateRole(id, changes),
    onSuccess: async (role) => {
      await invalidateAccess(queryClient, { me: true })
      mutationConfig?.onSuccess?.(role)
    },
  })
}

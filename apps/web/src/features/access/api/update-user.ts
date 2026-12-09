import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import { nameSchema } from "@/lib/auth"
import type { UpdateUserRequest, UserView } from "@/types/api"

import { userViewSchema } from "./get-users"
import { invalidateAccess } from "./invalidate-access"

export const updateUserInputSchema = z.object({
  display_name: nameSchema("Informe o nome."),
  role_ids: z.array(z.string()),
})
export type UpdateUserInput = z.infer<typeof updateUserInputSchema>

/**
 * Only what changed: the API refuses `role_ids` on yourself even when they
 * are the same, and each field it gets is checked against your permissions.
 * Null = nothing to send.
 *
 * @example userChanges(user, { display_name: "Ana", role_ids: [id] })
 */
export function userChanges(
  user: Pick<UserView, "display_name" | "roles">,
  input: UpdateUserInput
): UpdateUserRequest | null {
  const changes: UpdateUserRequest = {}
  if (input.display_name !== user.display_name) {
    changes.display_name = input.display_name
  }
  const before = new Set(user.roles.map((role) => role.id))
  const after = new Set(input.role_ids)
  const sameRoles =
    before.size === after.size && [...after].every((id) => before.has(id))
  if (!sameRoles) changes.role_ids = input.role_ids
  return Object.keys(changes).length === 0 ? null : changes
}

/**
 * `PATCH /users/{id}`.
 *
 * @example await updateUser(id, { display_name: "Ana Lima" })
 */
export function updateUser(
  id: string,
  changes: UpdateUserRequest
): Promise<UserView> {
  return api.patch(`/users/${encodeURIComponent(id)}`, changes, userViewSchema)
}

/** @example useUpdateUser({ mutationConfig: { onSuccess: close } }).mutate({ id, changes }) */
export function useUpdateUser({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (user: UserView) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateUserRequest }) =>
      updateUser(id, changes),
    onSuccess: async (user) => {
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.(user)
    },
  })
}

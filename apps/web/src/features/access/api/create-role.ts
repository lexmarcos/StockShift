import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import { nameSchema } from "@/lib/auth"
import type { CreateRoleRequest, RoleView } from "@/types/api"

import { roleViewSchema } from "./get-roles"
import { invalidateAccess } from "./invalidate-access"

/** Name + permission codes; shared by the create and edit forms. */
export const roleInputSchema = z.object({
  name: nameSchema("Informe o nome do papel."),
  permissions: z.array(z.string()),
})
export type RoleInput = z.infer<typeof roleInputSchema>

/**
 * `POST /roles`.
 *
 * @example await createRole({ name: "Conferente", permissions: [] })
 */
export function createRole(input: RoleInput): Promise<RoleView> {
  const body: CreateRoleRequest = input
  return api.postFor("/roles", body, roleViewSchema)
}

/** @example useCreateRole({ mutationConfig: { onSuccess: close } }).mutate(input) */
export function useCreateRole({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (role: RoleView) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createRole,
    onSuccess: async (role) => {
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.(role)
    },
  })
}

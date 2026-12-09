import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import { emailSchema, nameSchema } from "@/lib/auth"
import type { CreatedUserResponse, CreateUserRequest } from "@/types/api"

import { userViewSchema } from "./get-users"
import { invalidateAccess } from "./invalidate-access"

export const createUserInputSchema = z.object({
  email: emailSchema,
  display_name: nameSchema("Informe o nome."),
  role_ids: z.array(z.string()),
})
export type CreateUserInput = z.infer<typeof createUserInputSchema>

const createdUserSchema: z.ZodType<CreatedUserResponse> = z.object({
  user: userViewSchema,
  temporary_password: z.string(),
})

/**
 * `POST /users`: the answer carries the user's temporary password, shown
 * this once (the API keeps only its hash).
 *
 * @example const { user, temporary_password } = await createUser(input)
 */
export function createUser(
  input: CreateUserInput
): Promise<CreatedUserResponse> {
  const body: CreateUserRequest = input
  return api.postFor("/users", body, createdUserSchema)
}

/**
 * Creates a user and refetches the lists. `gcTime: 0` drops the finished
 * mutation (and the temporary password in its `data`) from the cache as
 * soon as the screen lets go of it with `reset()`.
 *
 * @example useCreateUser({ mutationConfig: { onSuccess: (created) => reveal(created) } })
 */
export function useCreateUser({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (created: CreatedUserResponse) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createUser,
    gcTime: 0,
    onSuccess: async (created) => {
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.(created)
    },
  })
}

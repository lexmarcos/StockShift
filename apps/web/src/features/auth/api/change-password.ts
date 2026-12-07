import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import {
  charCount,
  MAX_PASSWORD_CHARS,
  MIN_PASSWORD_CHARS,
  newPasswordSchema,
  refreshMe,
} from "@/lib/auth"
import type { ChangePasswordRequest, MeResponse } from "@/types/api"

// Every stored password is within the policy, so a current password outside
// it can't be right. Catching it here saves one of the 5 failed attempts the
// API shares with login.
const currentPasswordSchema = z
  .string()
  .min(1, { error: "Informe a senha atual.", abort: true })
  .refine((value) => {
    const count = charCount(value)
    return count >= MIN_PASSWORD_CHARS && count <= MAX_PASSWORD_CHARS
  }, `Senha atual incorreta. Toda senha tem de ${MIN_PASSWORD_CHARS} a ${MAX_PASSWORD_CHARS} caracteres.`)

export const SAME_PASSWORD_MESSAGE =
  "A nova senha precisa ser diferente da atual."

export const changePasswordInputSchema = z
  .object({
    current_password: currentPasswordSchema,
    new_password: newPasswordSchema,
  })
  .refine((input) => input.new_password !== input.current_password, {
    path: ["new_password"],
    message: SAME_PASSWORD_MESSAGE,
  })
export type ChangePasswordInput = z.infer<typeof changePasswordInputSchema>

/**
 * `POST /auth/password`: keeps this session, ends the user's other ones and
 * clears a pending password change. A 401 here is the session ending, which
 * the global handler deals with (CLAUDE.md "Global 401").
 *
 * @example await changePassword({ current_password, new_password })
 */
export function changePassword(input: ChangePasswordInput): Promise<void> {
  const body: ChangePasswordRequest = input
  return api.post("/auth/password", body)
}

/**
 * Changes the password, then reloads the user, so a cleared
 * `must_change_password` reaches the route guard before the caller moves on.
 *
 * @example useChangePassword({ mutationConfig: { onSuccess: () => navigate("/") } })
 */
export function useChangePassword({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (me: MeResponse) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: ChangePasswordInput) => {
      await changePassword(input)
      return refreshMe(queryClient)
    },
    onSuccess: (me) => mutationConfig?.onSuccess?.(me),
  })
}

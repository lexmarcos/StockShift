import { useMutation, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { TemporaryPasswordResponse } from "@/types/api"

import { invalidateAccess } from "./invalidate-access"

const temporaryPasswordSchema: z.ZodType<TemporaryPasswordResponse> = z.object({
  temporary_password: z.string(),
})

/**
 * `POST /users/{id}/password-reset`: their password stops working, their
 * sessions end, and the answer carries a temporary password, shown once.
 *
 * @example const { temporary_password } = await resetUserPassword(id)
 */
export function resetUserPassword(
  id: string
): Promise<TemporaryPasswordResponse> {
  return api.postFor(
    `/users/${encodeURIComponent(id)}/password-reset`,
    undefined,
    temporaryPasswordSchema
  )
}

/**
 * `gcTime: 0`: the temporary password in `data` leaves the cache once the
 * screen calls `reset()`.
 *
 * @example useResetUserPassword({ mutationConfig: { onSuccess: reveal } }).mutate(id)
 */
export function useResetUserPassword({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (answer: TemporaryPasswordResponse) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: resetUserPassword,
    gcTime: 0,
    onSuccess: async (answer) => {
      // `must_change_password` turns true on their row.
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.(answer)
    },
  })
}

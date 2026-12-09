import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

import { invalidateAccess } from "./invalidate-access"

/**
 * `DELETE /roles/{id}`: only custom roles nobody holds (409 otherwise).
 *
 * @example await deleteRole(id)
 */
export function deleteRole(id: string): Promise<void> {
  return api.delete(`/roles/${encodeURIComponent(id)}`)
}

/** @example useDeleteRole({ mutationConfig: { onSuccess: close } }).mutate(id) */
export function useDeleteRole({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: () => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteRole,
    onSuccess: async () => {
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.()
    },
    // A 409 means the list's user count was stale: show the real one.
    onError: () => invalidateAccess(queryClient),
  })
}

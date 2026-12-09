import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

import { invalidateAccess } from "./invalidate-access"

/** Disabled = can't log in; disabling also ends every session of theirs. */
export type AccessChange = "disable" | "enable"

/**
 * `POST /users/{id}/disable` or `/enable`. Enabling revives no session: the
 * person logs in again.
 *
 * @example await setUserAccess(id, "disable")
 */
export function setUserAccess(id: string, change: AccessChange): Promise<void> {
  return api.post(`/users/${encodeURIComponent(id)}/${change}`)
}

/**
 * The inverse change, for "Desfazer".
 *
 * @example inverseAccess("disable") // "enable"
 */
export function inverseAccess(change: AccessChange): AccessChange {
  return change === "disable" ? "enable" : "disable"
}

/** @example useSetUserAccess().mutate({ id, change: "disable" }) */
export function useSetUserAccess({
  mutationConfig,
}: {
  mutationConfig?: {
    onSuccess?: (variables: { id: string; change: AccessChange }) => void
  }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: AccessChange }) =>
      setUserAccess(id, change),
    onSuccess: async (_, variables) => {
      await invalidateAccess(queryClient)
      mutationConfig?.onSuccess?.(variables)
    },
  })
}

import { useMutation, useQueryClient } from "@tanstack/react-query"

import { invalidateCatalog } from "./invalidate-catalog"

export type CatalogMutationConfig<TData, TVariables> = {
  onSuccess?: (data: TData, variables: TVariables) => void
}

/**
 * A catalog write: refetches the catalog (also after a failure, since a 404
 * or 409 means what's on screen is stale), then calls the caller's
 * `onSuccess`.
 *
 * @example useCatalogMutation(createBrand, mutationConfig)
 */
export function useCatalogMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  mutationConfig?: CatalogMutationConfig<TData, TVariables>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async (data, variables) => {
      await invalidateCatalog(queryClient)
      mutationConfig?.onSuccess?.(data, variables)
    },
    onError: () => invalidateCatalog(queryClient),
  })
}

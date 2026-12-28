import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

// Stores and stock are one web: an entry changes a store's unit count, the
// overview, the variant's view and its units; a rename changes every place
// a store's name shows. So every inventory write refetches all of it (only
// what's on screen refetches at once; the rest is marked stale).
const INVENTORY_KEYS = [["stores"], ["stock"]] as const

/** @example await invalidateInventory(queryClient) */
export function invalidateInventory(
  queryClient: QueryClient
): Promise<unknown> {
  return Promise.all(
    INVENTORY_KEYS.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] })
    )
  )
}

export type InventoryMutationConfig<TData, TVariables> = {
  onSuccess?: (data: TData, variables: TVariables) => void
  onError?: (error: unknown, variables: TVariables) => void
}

/**
 * An inventory write: refetches stores and stock (after a failure too: a
 * 404 or 409 means what's on screen is stale), then calls `onSuccess` or
 * `onError`, also when the screen that sent it is gone.
 *
 * @example useInventoryMutation(createStore, mutationConfig)
 */
export function useInventoryMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  mutationConfig?: InventoryMutationConfig<TData, TVariables>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async (data, variables) => {
      await invalidateInventory(queryClient)
      mutationConfig?.onSuccess?.(data, variables)
    },
    onError: async (error, variables) => {
      await invalidateInventory(queryClient)
      mutationConfig?.onError?.(error, variables)
    },
  })
}

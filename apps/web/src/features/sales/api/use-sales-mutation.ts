import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

// A sale moves stock: its units leave (or, cancelled, come back to) a
// store, so the inventory's views (`["stock"]`, `["stores"]` unit counts)
// are stale after it, besides the sales and customers on screen. The keys
// are the inventory's on purpose (CLAUDE.md "Estoque": every inventory
// read lives under them).
const SALES_KEYS = [["sales"], ["customers"], ["stock"], ["stores"]] as const

/** @example await invalidateSales(queryClient) */
export function invalidateSales(queryClient: QueryClient): Promise<unknown> {
  return Promise.all(
    SALES_KEYS.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] })
    )
  )
}

export type SalesMutationConfig<TData, TVariables> = {
  onSuccess?: (data: TData, variables: TVariables) => void
}

/**
 * A sales or customers write: refetches sales, customers and stock (after
 * a failure too: a 404 or 409 means what's on screen is stale), then calls
 * `onSuccess`.
 *
 * @example useSalesMutation(createCustomer, mutationConfig)
 */
export function useSalesMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  mutationConfig?: SalesMutationConfig<TData, TVariables>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async (data, variables) => {
      await invalidateSales(queryClient)
      mutationConfig?.onSuccess?.(data, variables)
    },
    onError: () => invalidateSales(queryClient),
  })
}

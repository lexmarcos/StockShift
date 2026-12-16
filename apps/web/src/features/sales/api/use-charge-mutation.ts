import { useMutation, useQueryClient } from "@tanstack/react-query"

import type { CardCharge } from "@/types/api"

import { getCardChargeQueryOptions } from "./get-card-charge"

/**
 * A write that answers with a card charge: keeps the answer as the charge
 * read last, and refetches the charges without a sale (after a failure
 * too). It fails at once without a connection instead of waiting for one:
 * at the counter she must know, and a retry is always safe.
 *
 * @example useChargeMutation(createCardCharge)
 */
export function useChargeMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<CardCharge>
) {
  const queryClient = useQueryClient()
  const refreshList = () =>
    queryClient.invalidateQueries({ queryKey: ["sales", "charges"] })
  return useMutation({
    mutationFn,
    networkMode: "always",
    onSuccess: (charge) => {
      queryClient.setQueryData(
        getCardChargeQueryOptions(charge.id).queryKey,
        charge
      )
      void refreshList()
    },
    onError: () => void refreshList(),
  })
}

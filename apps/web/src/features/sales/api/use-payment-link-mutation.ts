import { useMutation, useQueryClient } from "@tanstack/react-query"

import type { PaymentLink } from "@/types/api"

import { getPaymentLinkQueryOptions } from "./get-payment-link"
import { invalidateSales } from "./use-sales-mutation"

/**
 * A write that answers with a payment link: keeps the answer as the link
 * read last and refetches what a sale refreshes (a link reserves, frees or
 * sells units), without making her wait for it. After a failure too: a 409
 * means someone else decided meanwhile. It fails at once without a
 * connection instead of waiting for one; a retry is always safe.
 *
 * @example usePaymentLinkMutation(createPaymentLink)
 */
export function usePaymentLinkMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<PaymentLink>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    networkMode: "always",
    onSuccess: (link) => {
      queryClient.setQueryData(
        getPaymentLinkQueryOptions(link.id).queryKey,
        link
      )
      void invalidateSales(queryClient)
    },
    onError: () => void invalidateSales(queryClient),
  })
}

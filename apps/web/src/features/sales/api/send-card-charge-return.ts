import { useMutation } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CardChargeReturnRequest } from "@/types/api"

/**
 * `POST /card-charge-returns` (public): the codes InfinitePay's app brought
 * back, from whatever browser it opened. The answer (204) says nothing of
 * the charge. A 401 would be this call's own answer, never "your session
 * ended": the page works without one.
 */
export function sendCardChargeReturn(
  request: CardChargeReturnRequest
): Promise<void> {
  return api.post("/card-charge-returns", request, { ownsUnauthorized: true })
}

/**
 * Fails at once without a connection (the page offers "Tentar de novo");
 * the codes stay in memory only.
 *
 * @example useSendCardChargeReturn().mutate({ order_ref, nsu, aut })
 */
export function useSendCardChargeReturn() {
  return useMutation({
    mutationFn: sendCardChargeReturn,
    networkMode: "always",
  })
}

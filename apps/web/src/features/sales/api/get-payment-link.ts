import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { PaymentLink } from "@/types/api"

import { paymentLinkSchema } from "./payment-link-schemas"

/** `GET /payment-links/{id}` (404 outside her stores). */
export function getPaymentLink(id: string): Promise<PaymentLink> {
  return api.get(`/payment-links/${encodeURIComponent(id)}`, paymentLinkSchema)
}

/**
 * Only the answer that asked InfinitePay for the address says why there is
 * none; a later read doesn't. While the link still has no address, the last
 * reason known here stays, or it would vanish with the next refetch.
 *
 * @example withKnownProblem(answerOfTheCreation, fresh).url_problem // "unavailable"
 */
export function withKnownProblem(
  before: PaymentLink | undefined,
  fresh: PaymentLink
): PaymentLink {
  const known = before?.url_problem ?? null
  const still = fresh.status === "waiting" && fresh.url === null
  return still && !fresh.url_problem && known !== null
    ? { ...fresh, url_problem: known }
    : fresh
}

const linkKey = (id: string) => ["sales", "links", "detail", id] as const

export function getPaymentLinkQueryOptions(id: string) {
  return queryOptions({
    queryKey: linkKey(id),
    queryFn: async ({ client }) => {
      const fresh = await getPaymentLink(id)
      return withKnownProblem(
        client.getQueryData<PaymentLink>(linkKey(id)),
        fresh
      )
    },
  })
}

/** @example const link = usePaymentLink(linkId) */
export function usePaymentLink(id: string) {
  return useQuery(getPaymentLinkQueryOptions(id))
}

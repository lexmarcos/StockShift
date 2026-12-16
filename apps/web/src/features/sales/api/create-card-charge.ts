import { api } from "@/lib/api-client"
import type { CardCharge, CardChargeRequest } from "@/types/api"

import { cardChargeSchema } from "./charge-schemas"
import { useChargeMutation } from "./use-charge-mutation"

/**
 * `POST /card-charges`: registers what InfinitePay's app will be asked to
 * charge, before it opens. The same idempotency key again answers with the
 * same charge (and reference) as it is now.
 */
export function createCardCharge(
  request: CardChargeRequest
): Promise<CardCharge> {
  return api.postFor("/card-charges", request, cardChargeSchema)
}

/** @example useCreateCardCharge().mutate({ store_id, idempotency_key, method: "credit_card", amount_cents: 10_000, installments: 3 }) */
export function useCreateCardCharge() {
  return useChargeMutation(createCardCharge)
}

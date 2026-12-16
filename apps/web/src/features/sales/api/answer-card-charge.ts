import { api } from "@/lib/api-client"
import type { CardCharge } from "@/types/api"

import { cardChargeSchema } from "./charge-schemas"
import { useChargeMutation } from "./use-charge-mutation"

/** What the seller says of a charge, after looking at InfinitePay's app. */
export type ChargeAnswer = "approve" | "decline" | "refund"

/**
 * `POST /card-charges/{id}/approve|decline|refund`: what she saw in
 * InfinitePay's app (nothing here moves money). Saying the same again
 * changes nothing (200), so a lost answer is simply sent again.
 */
export function answerCardCharge(input: {
  id: string
  answer: ChargeAnswer
}): Promise<CardCharge> {
  return api.postFor(
    `/card-charges/${encodeURIComponent(input.id)}/${input.answer}`,
    undefined,
    cardChargeSchema
  )
}

/** @example useAnswerCardCharge().mutate({ id: charge.id, answer: "approve" }) */
export function useAnswerCardCharge() {
  return useChargeMutation(answerCardCharge)
}

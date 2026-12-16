import { api } from "@/lib/api-client"
import type { ConfirmPaymentLinkRequest, PaymentLink } from "@/types/api"

import { paymentLinkSchema } from "./payment-link-schemas"
import { usePaymentLinkMutation } from "./use-payment-link-mutation"

/** How InfinitePay's page takes the money. */
export type LinkMethod = Extract<
  ConfirmPaymentLinkRequest["method"],
  "pix" | "credit_card"
>

/**
 * - `confirm`: she saw it paid in InfinitePay's app (makes the sale, or
 *   turns `paid` with why not);
 * - `give-up`: frees the units;
 * - `sell`: tries a paid link's sale again;
 * - `refund`: she gave the money back in InfinitePay's app;
 * - `url`: asks InfinitePay again for the address.
 */
export type LinkAnswer =
  | { answer: "confirm"; method: LinkMethod }
  | { answer: "give-up" | "sell" | "refund" | "url" }

/**
 * `POST /payment-links/{id}/<answer>`. Answering the same again changes
 * nothing, so a retry is safe.
 *
 * @example answerPaymentLink({ id, answer: "confirm", method: "pix" })
 */
export function answerPaymentLink(
  input: LinkAnswer & { id: string }
): Promise<PaymentLink> {
  return api.postFor(
    `/payment-links/${encodeURIComponent(input.id)}/${input.answer}`,
    input.answer === "confirm" ? { method: input.method } : undefined,
    paymentLinkSchema
  )
}

/** @example useAnswerPaymentLink().mutate({ id, answer: "give-up" }) */
export function useAnswerPaymentLink() {
  return usePaymentLinkMutation(answerPaymentLink)
}

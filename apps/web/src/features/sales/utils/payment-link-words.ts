import type { PaymentLink, PaymentLinkSummary } from "@/types/api"
import { formatShortMoment } from "@/utils/dates"

/**
 * Where a link stands for her:
 * - `waiting`: the customer can pay it;
 * - `no-address`: waiting, but InfinitePay gave no address to send;
 * - `expired`: past its deadline and nobody said whether it was paid;
 * - `paid`: the money came in and no sale was made;
 * - `given-up`, `sold`, `refunded`: decided.
 */
export type LinkStage =
  | "waiting"
  | "no-address"
  | "expired"
  | "paid"
  | "given-up"
  | "sold"
  | "refunded"

const DECIDED = {
  paid: "paid",
  cancelled: "given-up",
  sold: "sold",
  refunded: "refunded",
} as const

/**
 * @example linkStage({ status: "waiting", expired: true, url }) // "expired"
 */
export function linkStage(
  link: Pick<PaymentLink, "status" | "expired" | "url">
): LinkStage {
  if (link.status !== "waiting") return DECIDED[link.status]
  if (link.expired) return "expired"
  return link.url === null ? "no-address" : "waiting"
}

/** Whether she has something to say about it: the money or the answer is missing. */
export function needsAnswer(link: PaymentLinkSummary): boolean {
  const stage = linkStage(link)
  return stage === "paid" || stage === "expired"
}

/**
 * One line of state for a link in a list. `now` (ms) says whether a given
 * up one can still be paid.
 *
 * @example linkRowWords(link, Date.now()) // "Vale até 17/12 às 15:10"
 */
export function linkRowWords(link: PaymentLinkSummary, now: number): string {
  const deadline = formatShortMoment(link.expires_at)
  const words: Record<LinkStage, string> = {
    waiting: `Vale até ${deadline}`,
    "no-address": "Sem endereço: gere de novo",
    expired: `Venceu em ${deadline}`,
    paid: "Pago, mas sem venda",
    "given-up": stillPayable(link, now)
      ? `O cliente ainda consegue pagar até ${deadline}`
      : `Venceu em ${deadline}`,
    sold: "Virou venda",
    refunded: "Dinheiro devolvido",
  }
  return words[linkStage(link)]
}

/** InfinitePay can't cancel a link: one with an address takes money until its deadline. */
export function stillPayable(
  link: Pick<PaymentLink, "url" | "expires_at">,
  now: number
): boolean {
  return link.url !== null && now < Date.parse(link.expires_at)
}

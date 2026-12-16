import { ApiError } from "@/lib/api-client"
import type { Unsold } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { salesErrorMessage, unitRefusal } from "./describe-sales-error"

// pt-BR for what the API refuses about payment links, picked by its English
// detail. Keep the fragments in sync with apps/api: sales `app/error.rs`
// (PAYMENT_LINKS_NOT_CONFIGURED), `app/payment_links.rs` (addresses),
// `domain/payment_link.rs` (`LinkChangeRefused`), SalesRuleError's LinkTotal
// and the RAISEs of migrations 0026 and 0027; the tests quote them.

const NO_ADDRESS = /^payment link \S+ can't get an address: (.+)$/
const CHANGE_REFUSED =
  /^payment link \S+ can't be (?:paid|cancelled|sold|refunded): (.+)$/
const MIN_TOTAL =
  /^a payment link charges at least (\d+) cents, got a total of \d+ cents$/

const ADDRESS_WORDS: Record<string, string> = {
  "it already has one": "Este link já tem endereço.",
  "it expired": "Este link já venceu.",
  "it was given up": "Alguém já desistiu deste link.",
  "it was already paid": "Este link já foi marcado como pago.",
}

const CHANGE_WORDS: Record<string, string> = {
  "it was already refunded": "O dinheiro deste link já foi devolvido.",
  "it was already confirmed as paid": "Este link já foi marcado como pago.",
  "it already made a sale": "Este link já virou venda.",
  "it was never confirmed as paid":
    "Este link ainda não foi marcado como pago.",
}

/**
 * Whether the API said links are off for this company (503 "payment links
 * are not configured"): an answer, unlike any other 5xx.
 */
export function linksNotConfigured(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 503 &&
    error.detail === "payment links are not configured"
  )
}

/**
 * Whether an action was refused because the link isn't where the screen
 * showed it any more: someone else decided meanwhile (409).
 *
 * @example linkMovedOn(new ApiError(409, "payment link l-1 can't be cancelled: it already made a sale", null)) // true
 */
export function linkMovedOn(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (NO_ADDRESS.test(error.detail) || CHANGE_REFUSED.test(error.detail))
  )
}

/**
 * A failure about payment links in pt-BR; what isn't about them reads like
 * any sale's (`salesErrorMessage`).
 *
 * @example linkErrorMessage(new ApiError(503, "payment links are not configured", null)) // "Cobrar por link não está ligado…"
 */
export function linkErrorMessage(error: unknown): string {
  if (linksNotConfigured(error))
    return "Cobrar por link não está ligado no StockShift. Receba de outra forma."
  const known = error instanceof ApiError ? linkMessage(error.detail) : null
  return known ?? salesErrorMessage(error)
}

function linkMessage(detail: string): string | null {
  const address = NO_ADDRESS.exec(detail)?.[1]
  if (address) return ADDRESS_WORDS[address] ?? null
  const change = CHANGE_REFUSED.exec(detail)?.[1]
  if (change) return CHANGE_WORDS[change] ?? null
  const least = MIN_TOTAL.exec(detail)?.[1]
  if (least)
    return `O InfinitePay só cobra por link a partir de ${formatBrl(Number(least))}.`
  if (/^payment link \S+ not found$/.test(detail))
    return "Este link não foi encontrado nas suas lojas."
  if (/^idempotency key \S+ was already used/.test(detail))
    return "Não deu para gerar o link. Toque em “Cobrar por link” de novo."
  return null
}

/**
 * Why a paid link made no sale, and what helps.
 *
 * @example unsoldWords({ reason: "unit_unavailable", detail: "unit 7K3QX9M can't be sold: already sold" }) // "A unidade 7K3QX9M já foi vendida."
 */
export function unsoldWords({ reason, detail }: Unsold): string {
  if (reason === "given_up")
    return "Vocês tinham desistido deste link antes de o pagamento ser marcado, e os itens ficaram livres. Se eles ainda estão na loja, faça a venda."
  if (reason === "customer_archived")
    return "O cliente está arquivado. Reative o cadastro dele em Clientes e faça a venda."
  if (reason === "unit_unavailable") {
    const unit = unitRefusal(detail)
    return unit
      ? `A unidade ${unit.code} ${unit.why}.`
      : "Algum dos itens não pode mais ser vendido nesta loja."
  }
  return /^store \S+ is archived/.test(detail)
    ? "A loja está arquivada. Reative a loja em Conta › Lojas e faça a venda."
    : "O StockShift não aceitou esta venda. Tente de novo ou devolva o dinheiro."
}

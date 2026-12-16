import { ApiError } from "@/lib/api-client"
import { formatBrl } from "@/utils/money"

import { paymentMethodLabel } from "./payment-methods"

// pt-BR for what the API refuses about card charges, picked by its English
// detail. Keep the fragments in sync with apps/api: `sales-domain`
// (SalesRuleError's Charge*, `ChargeChangeRefused`), `app/charge_use.rs`,
// `app/error.rs` and the RAISEs of migration 0025; the tests quote them.

const MISMATCH =
  /^payments\[\d+\] is \w+ of \d+ cents, but card charge \S+ was (debit_card|credit_card) of (\d+) cents$/
const USE_REFUSED = /^card charge \S+ can't pay (?:this|a) sale: (.+)$/
const CHANGE_REFUSED =
  /^card charge \S+ can't be (?:approved|declined|refunded): (.+)$/

/**
 * The sale that a charge already paid, when that is why the API refused
 * (409 "…: it already paid sale X" or "…: it paid sale X").
 *
 * @example paidSaleId(error) // "0193…"
 */
export function paidSaleId(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  return (
    /^card charge \S+ can't .+: it (?:already )?paid sale (\S+)$/.exec(
      error.detail
    )?.[1] ?? null
  )
}

/** Whether the API refused something about a card charge (its row is stale). */
export function aboutCharge(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    [404, 409, 422].includes(error.status) &&
    /card charge|charge_id/.test(error.detail)
  )
}

/**
 * The refusal in pt-BR, or null when it isn't about a card charge.
 *
 * @example chargeMessage("card charge 0193 can't pay this sale: it was refunded") // "O dinheiro desta cobrança…"
 */
export function chargeMessage(detail: string): string | null {
  const use = USE_REFUSED.exec(detail)?.[1]
  if (use) return payRefusal(use)
  const change = CHANGE_REFUSED.exec(detail)?.[1]
  if (change) return changeRefusal(change)
  const mismatch = MISMATCH.exec(detail)
  if (mismatch?.[1] === "debit_card" || mismatch?.[1] === "credit_card")
    return `A cobrança no InfinitePay foi de ${formatBrl(Number(mismatch[2]))} no ${paymentMethodLabel(mismatch[1]).toLowerCase()}. Confira o pagamento e tente de novo.`
  if (detail === "a card charge of this sale already paid another")
    return ALREADY_PAID
  if (/^payments\[\d+\]\.charge_id \S+ is already on another row$/.test(detail))
    return "A mesma cobrança do InfinitePay está em dois pagamentos. Tire um deles."
  if (/^card charge \S+ not found$/.test(detail))
    return "Esta cobrança do InfinitePay não foi encontrada nas suas lojas."
  return termsMessage(detail)
}

const ALREADY_PAID = "Esta cobrança do InfinitePay já pagou outra venda."

function payRefusal(why: string): string | null {
  if (/wasn't approved yet$|^it is open$/.test(why))
    return "A cobrança no InfinitePay ainda está sem resposta. Diga se ela aprovou e finalize de novo."
  if (/^it (?:was|is) declined$/.test(why))
    return "Esta cobrança do InfinitePay foi marcada como não aprovada. Cobre de novo ou mude a forma de pagamento."
  if (/^it (?:was|is) refunded$/.test(why))
    return "O dinheiro desta cobrança do InfinitePay já foi devolvido. Cobre de novo ou mude a forma de pagamento."
  if (why.startsWith("it already paid sale ")) return ALREADY_PAID
  if (why === "it was made in another store")
    return "Esta cobrança do InfinitePay foi feita em outra loja. Tire-a desta venda e use numa venda daquela loja."
  return null
}

function changeRefusal(why: string): string | null {
  if (why.startsWith("it paid sale ")) return ALREADY_PAID
  if (why === "it was already refunded")
    return "O dinheiro desta cobrança já foi devolvido."
  if (why === "it was already approved")
    return "Esta cobrança já foi marcada como aprovada."
  if (why === "it was never approved")
    return "Esta cobrança não está como aprovada: não há o que devolver."
  return null
}

function termsMessage(detail: string): string | null {
  const least =
    /^amount_cents must be >= (\d+) \(at least \d+ per installment, (\d+) asked\)/.exec(
      detail
    )
  if (least?.[1] === "100") return "O InfinitePay só cobra a partir de R$ 1,00."
  if (least)
    return `Cada parcela tem de ser de R$ 1,00 ou mais. Escolha menos de ${least[2] ?? ""} parcelas.`
  if (detail.startsWith("installments must be 1..12 for credit_card"))
    return "O InfinitePay parcela de 1 a 12 vezes."
  if (detail.startsWith("installments must be 1..1 for debit_card"))
    return "No débito não dá para parcelar."
  if (/^method .+ can't be charged/.test(detail))
    return "O InfinitePay só cobra no débito ou no crédito."
  return null
}

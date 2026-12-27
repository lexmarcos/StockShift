import { ApiError } from "@/lib/api-client"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { FIADO_NEEDS_CUSTOMER } from "./installment-plan"

// pt-BR for the fiado 422s, picked by the API's English detail. Keep the
// fragments in sync with apps/api `crates/sales/domain/src/lib.rs`
// (SalesRuleError: InstallmentCount, DueDate, FirstDueOutOfRange,
// FiadoTooSmall, FiadoNeedsCustomer, TooManyFiado, FiadoTerms,
// TermsWithoutFiado, ReceivedMethod, ReceivedAmount, Overpayment) and the
// SSFIA / SSPAY RAISEs of migrations 0024 and 0033 (same words). The tests quote them.

const OVERPAYMENT =
  /^a payment of \d+ cents is more than the (\d+) cents the customer owes$/

/** Received on an earlier day: more than was owed of what existed then (the detail says only "sales", old debts count too). */
const OVERPAYMENT_THEN =
  /^a payment of \d+ cents on (\S+) is more than the (\d+) cents owed of sales made until then$/

/**
 * What the customer owes in her stores, when a payment was refused for
 * being more than that (422 "a payment of X cents is more than the Y cents
 * the customer owes").
 *
 * @example owedCents(new ApiError(422, "a payment of 5000 cents is more than the 3000 cents the customer owes", null)) // 3000
 */
export function owedCents(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null
  const owed = OVERPAYMENT.exec(error.detail)?.[1]
  return owed === undefined ? null : Number(owed)
}

/**
 * A payment more than the customer owes, in words with the balance.
 *
 * @example overpaymentWords(3000) // "O valor passa do que o cliente deve: R$ 30,00. Receba no máximo isso."
 */
export function overpaymentWords(owed: number): string {
  if (owed === 0) return "Este cliente não deve nada no fiado das suas lojas."
  return `O valor passa do que o cliente deve: ${formatBrl(owed)}. Receba no máximo isso.`
}

/**
 * A payment dated `day` for more than what existed by then still owes: the
 * sales made and the old debts whose balance is from that day or before.
 *
 * @example overpaymentThenWords(1000, "2026-11-30") // "Das vendas e dívidas antigas até 30/11/2026, falta pagar R$ 10,00. …"
 */
export function overpaymentThenWords(owed: number, day: string): string {
  const until = `Das vendas e dívidas antigas até ${formatDay(day)}`
  return owed === 0
    ? `${until}, não falta pagar nada. Confira a data do pagamento.`
    : `${until}, falta pagar ${formatBrl(owed)}. Confira a data ou receba no máximo isso.`
}

/**
 * A fiado detail (a sale's terms or a customer payment) in pt-BR, or null
 * when it isn't one.
 *
 * @example fiadoMessage("fiado needs a customer: set customer_id") // "Fiado precisa de cliente: …"
 */
export function fiadoMessage(detail: string): string | null {
  return termsMessage(detail) ?? receivedMessage(detail)
}

function termsMessage(detail: string): string | null {
  if (detail.startsWith("fiado needs a customer")) return FIADO_NEEDS_CUSTOMER
  const range =
    /^the first installment is due on \S+; it must be between (\S+) \(the sale's date\) and (\S+)$/.exec(
      detail
    )
  if (range?.[1] && range[2])
    return `A primeira parcela vence entre ${formatDay(range[1])} e ${formatDay(range[2])}. Escolha outra data.`
  const small =
    /^fiado of (\d+) cents can't be split into (\d+) installments/.exec(detail)
  if (small?.[1] && small[2])
    return `${formatBrl(Number(small[1]))} não dá ${small[2]} parcelas de pelo menos ${formatBrl(1)}. Diminua as parcelas.`
  if (/installments\.count must be 1\.\.12/.test(detail))
    return "Escolha de 1 a 12 parcelas."
  if (/installments\.first_due_on .* is not a date/.test(detail))
    return "Escolha a data da primeira parcela."
  if (/^payments has \d+ fiado rows/.test(detail))
    return "Use uma só forma Fiado, com todo o valor do fiado nela."
  if (
    /installments (is required for fiado|only goes with method fiado)/.test(
      detail
    )
  )
    return "Confira as formas de pagamento e tente de novo."
  return null
}

function receivedMessage(detail: string): string | null {
  const owed = OVERPAYMENT.exec(detail)?.[1]
  if (owed !== undefined) return overpaymentWords(Number(owed))
  const then = OVERPAYMENT_THEN.exec(detail)
  if (then?.[1] && then[2])
    return overpaymentThenWords(Number(then[2]), then[1])
  if (detail.startsWith("amount_cents must be > 0"))
    return "Informe um valor maior que zero."
  if (
    /^method .* is unknown, expected cash, pix, debit_card or credit_card$/.test(
      detail
    )
  )
    return "Escolha como o cliente pagou."
  return null
}

import { formatBrl } from "@/utils/money"

import { saleTotal } from "./charge-terms"
import { awaitsLink } from "./payment-link-draft"
import { cardWords } from "./payment-methods"
import { saleSubtotal, type SaleDraft } from "./sale-draft"
import {
  cardInstallmentsOf,
  fixedCharge,
  isChosen,
  resolveDiscount,
  rowCents,
  rowCharge,
  rowsCents,
  type ChosenRow,
  type PaymentRow,
} from "./sale-money"

/** How the sale will be paid, in a few words; `todo`: what it still asks for. */
export type PaymentSummary = { text: string; todo: boolean }

const todo = (text: string): PaymentSummary => ({ text, todo: true })
const settled = (text: string): PaymentSummary => ({ text, todo: false })

/**
 * How the sale is paid, beside its total above the main button: the only
 * thing about the payment sure to be on screen when she finishes it. It
 * names a payment only when that is how the whole total is paid; else it
 * says what is missing.
 *
 * @example paymentSummary(newSaleDraft()) // { text: "Nenhum item ainda", todo: false }
 * @example paymentSummary(creditDraft) // { text: "Cartão de crédito em 3x", todo: false }
 */
export function paymentSummary(draft: SaleDraft): PaymentSummary {
  const { payments: rows } = draft
  if (awaitsLink(draft)) return settled("Link de pagamento")
  if (draft.lines.length === 0) return settled("Nenhum item ainda")
  if (!resolveDiscount(draft.discount, saleSubtotal(draft)).ok)
    return todo("Corrija o desconto")
  if (rows.some((row) => rowCharge(row) && !fixedCharge(row)))
    return todo("Resolva a cobrança")
  const total = saleTotal(draft)
  if (total === 0 && !rows.some(fixedCharge)) return settled("Nada a receber")
  if (!rows.every(isChosen)) return todo("Escolha o pagamento")
  const [only] = rows
  const whole = rows.length === 1 && fixedCharge(only) === null
  const gap = whole ? null : gapWords(rows, total)
  if (gap) return todo(gap)
  if (draft.customer === null && rows.some((row) => row.method === "fiado"))
    return todo("Fiado: escolha o cliente")
  return settled(only && rows.length === 1 ? rowWords(only) : splitWords(rows))
}

/** Why the rows don't pay the total yet, or null. */
function gapWords(rows: readonly PaymentRow[], total: number): string | null {
  const missing = total - rowsCents(rows)
  if (missing > 0) return `Falta ${formatBrl(missing)}`
  if (missing < 0) return `${formatBrl(-missing)} a mais`
  return rows.some((row) => rowCents(row) <= 0) ? "Falta um valor" : null
}

function rowWords(row: ChosenRow): string {
  if (row.method !== "fiado")
    return cardWords(
      row.method,
      rowCharge(row)?.installments ?? cardInstallmentsOf(row)
    )
  const { count } = row.installments
  return `Fiado em ${count} ${count === 1 ? "parcela" : "parcelas"}`
}

/** "Pix, 2 cartões e fiado": how a split sale is paid, each kind once. */
function splitWords(rows: readonly ChosenRow[]): string {
  const cards = rows.filter(
    (row) => row.method === "debit_card" || row.method === "credit_card"
  ).length
  const names: Record<ChosenRow["method"], string> = {
    cash: "dinheiro",
    pix: "Pix",
    debit_card: cards > 1 ? `${cards} cartões` : "cartão",
    credit_card: cards > 1 ? `${cards} cartões` : "cartão",
    fiado: "fiado",
  }
  const kinds = [...new Set(rows.map((row) => names[row.method]))]
  const last = kinds.pop() ?? ""
  const words = kinds.length > 0 ? `${kinds.join(", ")} e ${last}` : last
  return words.charAt(0).toUpperCase() + words.slice(1)
}

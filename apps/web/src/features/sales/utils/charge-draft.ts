import type { CardCharge } from "@/types/api"

import { addCharge, unansweredIndex } from "./charge-rows"
import type { SaleDraft } from "./sale-draft"
import { rowCharge } from "./sale-money"

/**
 * Whether the sale being made on this device holds the charge (by id, or
 * by the reference InfinitePay's return brings).
 *
 * @example draftHolds(draft, { orderRef: "ss-…" })
 */
export function draftHolds(
  draft: SaleDraft | null,
  charge: { id: string } | { orderRef: string }
): boolean {
  if (!draft) return false
  return draft.payments.some((row) => {
    const held = rowCharge(row)
    if (!held) return false
    return "id" in charge
      ? held.id === charge.id
      : held.orderRef === charge.orderRef
  })
}

/**
 * "Usar numa venda": the draft with an approved charge of no sale as one
 * of its payments, or why it can't go there (in pt-BR). A charge only pays
 * a sale of its own store, so an empty draft moves to it.
 *
 * @example chargeIntoDraft(newSaleDraft(), charge) // { draft: { payments: [the charge's row], … } }
 */
export function chargeIntoDraft(
  draft: SaleDraft,
  charge: CardCharge
): { draft: SaleDraft } | { problem: string } {
  if (draft.uncertain)
    return {
      problem:
        "A venda aberta neste aparelho ainda não foi confirmada. Abra “Nova venda” e toque em “Tentar de novo” antes.",
    }
  if (unansweredIndex(draft.payments) !== -1)
    return {
      problem:
        "A venda aberta neste aparelho tem outra cobrança sem resposta. Responda a essa cobrança antes.",
    }
  const elsewhere =
    draft.storeId !== null &&
    draft.storeId !== charge.store_id &&
    (draft.lines.length > 0 ||
      draft.payments.some((row) => rowCharge(row) !== null))
  if (elsewhere)
    return {
      problem:
        "A venda aberta neste aparelho é de outra loja. Termine ou descarte essa venda antes.",
    }
  const payments = addCharge(draft.payments, charge)
  if (!payments)
    return {
      problem:
        "A venda aberta já tem o máximo de formas de pagamento. Tire uma delas antes.",
    }
  return { draft: { ...draft, storeId: charge.store_id, payments } }
}

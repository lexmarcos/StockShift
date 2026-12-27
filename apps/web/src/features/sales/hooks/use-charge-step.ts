import { useRef } from "react"

import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { CardCharge } from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import { useAnswerCardCharge } from "../api/answer-card-charge"
import { useCreateCardCharge } from "../api/create-card-charge"
import { getCardCharge } from "../api/get-card-charge"
import {
  changeCharge,
  chargeIndex,
  forgetCharge,
  settleCharge,
  startCharge,
} from "../utils/charge-rows"
import type { SaleDraft } from "../utils/sale-draft"
import { rowCharge } from "../utils/sale-money"
import type { ChangeSaleDraft, SettleSaleDraft } from "./use-sale-draft"

type Draft = { draft: SaleDraft; change: ChangeSaleDraft }

/** The row of `key` without its charge (it was never opened, or she pays another way). */
function forget(draft: SaleDraft, key: string): SaleDraft {
  const index = chargeIndex(draft.payments, key)
  return { ...draft, payments: forgetCharge(draft.payments, index) }
}

/**
 * Reads each charge of the draft again, after the API refused one: its row
 * then says what became of it.
 */
export async function refreshCharges({ draft, change }: Draft) {
  await Promise.all(
    draft.payments.map(async (row) => {
      const charge = rowCharge(row)
      if (!charge?.id) return
      const now = await getCardCharge(charge.id).catch(() => null)
      if (now)
        change((d) => ({
          ...d,
          payments: settleCharge(d.payments, charge.key, now),
        }))
    })
  )
}

/**
 * What a charge in InfinitePay's app goes through on a sale's row, each
 * step saved in the draft: `prepare` saves a fresh key and registers the
 * charge (a lost answer keeps the key, and `prepareAgain` replays the same
 * charge; a refusal drops it), `opened` as the app is opened, then her
 * answer. Nothing but `answer` (or an answer given elsewhere: `settle`)
 * ever moves its status.
 *
 * Her answer may come back once this screen is gone or after another tab
 * went on: it settles the draft on the device (`settleDraft`), like a
 * sale's.
 *
 * @example const steps = useChargeStep({ draft, change, settleDraft })
 */
export function useChargeStep({
  draft,
  change,
  settleDraft,
}: Draft & { settleDraft: SettleSaleDraft }) {
  const create = useCreateCardCharge()
  const answer = useAnswerCardCharge()
  const replying = useRef(false)
  const settle = (key: string, charge: CardCharge) =>
    change((d) => ({ ...d, payments: settleCharge(d.payments, key, charge) }))

  const register = (
    key: string,
    terms: {
      method: "debit_card" | "credit_card"
      cents: number
      count: number
    }
  ) => {
    if (draft.storeId === null) return
    create.mutate(
      {
        store_id: draft.storeId,
        idempotency_key: key,
        method: terms.method,
        amount_cents: terms.cents,
        installments: terms.count,
      },
      {
        onSuccess: (charge) => settle(key, charge),
        onError: (error) => {
          if (!outcomeUnknown(error)) change((d) => forget(d, key))
        },
      }
    )
  }

  const prepare = (index: number, cents: number, count: number) => {
    const method = draft.payments[index]?.method
    if (method !== "debit_card" && method !== "credit_card") return
    const key = randomUuid()
    answer.reset()
    change((d) => ({
      ...d,
      payments: startCharge(d.payments, index, {
        key,
        amountCents: cents,
        installments: count,
      }),
    }))
    register(key, { method, cents, count })
  }

  const prepareAgain = (index: number) => {
    const row = draft.payments[index]
    const charge = rowCharge(row)
    if (
      !charge ||
      (row?.method !== "debit_card" && row?.method !== "credit_card")
    )
      return
    const { amountCents: cents, installments: count } = charge
    register(charge.key, { method: row.method, cents, count })
  }

  /** Edits the draft on the device, if this sale is still the one there. */
  const amend = (edit: (d: SaleDraft) => SaleDraft) =>
    settleDraft(draft.idempotencyKey, edit)

  /**
   * Sends her answer; `then` runs once the API has it, after the row
   * settled, with the charge and the draft on the device (null: that sale
   * is no longer here). Through the promise: `mutate`'s own callbacks don't
   * run after an unmount, and her answer may finish the sale.
   */
  const reply = async (
    charge: { key: string; id: string | null },
    say: "approve" | "decline",
    then?: (charge: CardCharge, draft: SaleDraft | null) => void
  ): Promise<void> => {
    // A second tap before the buttons show they are busy.
    if (charge.id === null || replying.current) return
    replying.current = true
    try {
      const now = await answer.mutateAsync({ id: charge.id, answer: say })
      const saved = amend((d) => ({
        ...d,
        payments: settleCharge(d.payments, charge.key, now),
      }))
      then?.(now, saved)
    } catch (error) {
      if (error instanceof ApiError)
        void refreshCharges({ draft, change: amend })
    } finally {
      replying.current = false
    }
  }

  return {
    create,
    answer,
    settle,
    prepare,
    prepareAgain,
    reply: (...args: Parameters<typeof reply>) => void reply(...args),
    opened: (key: string) =>
      change((d) => ({
        ...d,
        payments: changeCharge(d.payments, key, { opened: true }),
      })),
    forget: (key: string) => change((d) => forget(d, key)),
  }
}

export type ChargeSteps = ReturnType<typeof useChargeStep>

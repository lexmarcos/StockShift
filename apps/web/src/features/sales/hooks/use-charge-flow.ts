import { useEffect, useState } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import type { CardCharge } from "@/types/api"

import { useChargeServices } from "../components/charge-services"
import type { RowCharge } from "../utils/charge-state"
import { installmentOptions } from "../utils/charge-terms"
import type { SaleDraft } from "../utils/sale-draft"
import {
  cardInstallmentsOf,
  rowCharge,
  type PaymentRow,
} from "../utils/sale-money"
import type { ChargeSteps } from "./use-charge-step"
import { useChargeWatch } from "./use-charge-watch"

/** The card row being dealt with; its charge is already in the draft. */
export type ChargeTask = { index: number }

export type ChargeFlowInput = OverlayTaskProps & {
  task: ChargeTask
  row: PaymentRow | undefined
  /** What the row pays: what a new charge would take. */
  amountCents: number
  /** Why a new charge can't be made now (the sale isn't ready), or null. */
  problem: string | null
  steps: ChargeSteps
  /** What "Sim, aprovou" does besides recording it, in words and in deed. */
  sale: ChargedSale
}

/** The sale around the charge: what her answer does to it. */
export type ChargedSale = {
  /** What it still needs once the charge is approved; null = "Sim" finishes it. */
  missing: string | null
  /** The cash and Pix finishing it records as received too, or null. */
  otherMoney: string | null
  /** It is on its way. */
  finishing: boolean
  /** `finish`: the button said it would finish the sale. */
  onApproved: (
    charge: CardCharge,
    draft: SaleDraft | null,
    finish: boolean
  ) => void
  /** Finishes a sale whose card is approved. */
  onFinish: () => void
  /** Back to the sale, on what it still needs. */
  onBack: () => void
}

/** A charge whose reference exists: InfinitePay's app can be opened on it. */
export type ReadyCharge = RowCharge & { id: string; orderRef: string }

function readyCharge(charge: RowCharge | null): ReadyCharge | null {
  if (!charge || charge.id === null || charge.orderRef === null) return null
  return { ...charge, id: charge.id, orderRef: charge.orderRef }
}

// How long the link stays on the page after the tap: long enough for the
// phone to follow it before the question takes its place, and for a second
// tap of a double tap to find nothing to open.
const LEAVING_MS = 600

/** Opening InfinitePay's app, or asking first when it was opened before. */
function useLeaving() {
  const [reopening, setReopening] = useState(false)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => {
      setLeaving(false)
      setReopening(false)
    }, LEAVING_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  return { reopening, setReopening, leaving, setLeaving }
}

export type ChargeFlow = {
  charge: RowCharge | null
  ready: ReadyCharge | null
  method: "debit_card" | "credit_card" | null
  amountCents: number
  problem: string | null
  /** The charge as the API has it, with the codes when they arrived. */
  watched: CardCharge | null
  /** InfinitePay's app was opened with it (codes prove it, if nothing else). */
  asked: boolean
  /** Settled or taken off elsewhere (another tab): nothing left to show. */
  gone: boolean
  /** The installments charging again will take. */
  count: number
  setCount: (count: number) => void
  /** A new charge on the row: after a refused request, or a dead charge. */
  chargeAgain: () => void
  onPhone: boolean
  steps: ChargeSteps
  close: () => void
  /** `finish`: what the button pressed said it would do. */
  approve: (finish: boolean) => void
  sale: ChargedSale
  index: number
} & ReturnType<typeof useLeaving>

/**
 * What the row already says: the installments of the charge it had (one
 * that died is charged again the same way), or "Em quantas vezes?".
 */
function startCount(row: PaymentRow | undefined): number {
  if (row?.method !== "credit_card") return 1
  return rowCharge(row)?.installments ?? cardInstallmentsOf(row) ?? 1
}

/** `count` as far as the amount allows. */
function allowedCount(count: number, amountCents: number): number {
  const most = installmentOptions(amountCents).length
  return Math.min(count, Math.max(most, 1))
}

/**
 * The state of the charge overlay: what the draft's row says, plus what
 * lives only while it is open (other installments for charging again,
 * whether she asked to open the app again). The steps that draw it are in
 * `components/charge-steps.tsx`.
 *
 * @example const flow = useChargeFlow(props)
 */
export function useChargeFlow(input: ChargeFlowInput): ChargeFlow {
  const { row, task, steps, amountCents } = input
  const { onPhone } = useChargeServices()
  const [chosen, setCount] = useState(() => startCount(row))
  const count = allowedCount(chosen, amountCents)
  const leaving = useLeaving()
  const charge = rowCharge(row)
  const ready = readyCharge(charge)
  const watched = useChargeWatch(
    charge?.status === "open" ? charge.id : null,
    (now) => {
      if (charge) steps.settle(charge.key, now)
    }
  )
  const method =
    row?.method === "debit_card" || row?.method === "credit_card"
      ? row.method
      : null
  return {
    ...leaving,
    charge,
    ready,
    method,
    amountCents,
    problem: input.problem,
    watched,
    asked: charge?.opened === true || (watched?.codes ?? null) !== null,
    // A refused request drops the charge, but still has its reason to say.
    gone: charge === null && steps.create.error === null,
    count,
    setCount,
    chargeAgain: () => steps.prepare(task.index, amountCents, count),
    onPhone,
    steps,
    close: () => input.onOpenChange(false),
    approve: (finish) => {
      if (charge)
        steps.reply(charge, "approve", (now, draft) =>
          input.sale.onApproved(now, draft, finish)
        )
    },
    sale: input.sale,
    index: task.index,
  }
}

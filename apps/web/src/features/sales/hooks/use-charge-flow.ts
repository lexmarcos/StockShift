import { useEffect, useState } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import type { CardCharge } from "@/types/api"

import { useChargeServices } from "../components/charge-services"
import type { RowCharge } from "../utils/charge-state"
import { installmentOptions } from "../utils/charge-terms"
import {
  cardInstallmentsOf,
  rowCharge,
  type PaymentRow,
} from "../utils/sale-money"
import type { ChargeSteps } from "./use-charge-step"
import { useChargeWatch } from "./use-charge-watch"

/** "start" a charge on a row; "answer" goes on with the one it has. */
export type ChargeTask = { index: number; kind: "start" | "answer" }

export type ChargeFlowInput = OverlayTaskProps & {
  task: ChargeTask
  row: PaymentRow | undefined
  /** What the row pays: what a new charge would take. */
  amountCents: number
  /** Why a new charge can't be made now (the sale isn't ready), or null. */
  problem: string | null
  steps: ChargeSteps
  onApproved: () => void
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
  /** Choosing the terms of a new charge: the first, or in place of a dead one. */
  choosing: boolean
  /** Answered or taken off elsewhere (another tab): nothing left to show. */
  gone: boolean
  /** The installments a new charge will take. */
  count: number
  setCount: (count: number) => void
  start: () => void
  retry: () => void
  onPhone: boolean
  steps: ChargeSteps
  close: () => void
  approve: () => void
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
 * lives only while it is open (the installments being chosen, whether she
 * asked to open the app again). The steps that draw it are in
 * `components/charge-steps.tsx`.
 *
 * @example const flow = useChargeFlow(props)
 */
export function useChargeFlow(input: ChargeFlowInput): ChargeFlow {
  const { row, task, steps, amountCents } = input
  const { onPhone } = useChargeServices()
  const [begun, setBegun] = useState(task.kind === "start")
  const [replacing, setReplacing] = useState<string | null>(null)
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
  const start = () => steps.prepare(task.index, amountCents, count)
  return {
    ...leaving,
    charge,
    ready,
    method,
    amountCents,
    problem: input.problem,
    watched,
    asked: charge?.opened === true || (watched?.codes ?? null) !== null,
    choosing: charge === null || charge.key === replacing,
    gone: charge === null && (!begun || method === null),
    count,
    setCount,
    start,
    retry: () => {
      setBegun(true)
      setCount(startCount(row))
      setReplacing(charge?.key ?? null)
      if (method === "debit_card") steps.prepare(task.index, amountCents, 1)
    },
    onPhone,
    steps,
    close: () => input.onOpenChange(false),
    approve: () => {
      if (charge) steps.reply(charge, "approve", input.onApproved)
    },
    index: task.index,
  }
}

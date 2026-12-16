import type { ReactNode } from "react"

import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useShowToast } from "@/lib/toasts"
import { formatBrl } from "@/utils/money"

import { ChargeOverlay } from "../components/charge-overlay"
import {
  ChargeReleaseOverlay,
  type ReleaseTask,
} from "../components/charge-release-overlay"
import type { ChargeContext } from "../components/charge-row"
import { useChargeServices } from "../components/charge-services"
import { forgetCharge, unansweredIndex } from "../utils/charge-rows"
import { chargeProblem, saleTotal } from "../utils/charge-terms"
import type { SaleDraft } from "../utils/sale-draft"
import { rowAmountCents, rowCharge } from "../utils/sale-money"
import type { ChargeTask } from "./use-charge-flow"
import { useChargeStep } from "./use-charge-step"
import type { ChangeSaleDraft } from "./use-sale-draft"

export type SaleCharges = {
  /** A charge waits for her answer: the sale is locked until she gives it. */
  unanswered: { opened: boolean; onAnswer: () => void } | null
  /** For the payment rows. */
  rows: ChargeContext
  /** The total got lower than the card paid: give it back, charge again. */
  onRecharge: (index: number) => void
  onDiscard: () => void
  /** The one overlay of these tasks: render it once. */
  overlay: ReactNode
}

/**
 * InfinitePay's part of "Nova venda": charging a card row, answering the
 * question, taking a charge off and dropping the sale. A screen that opens
 * with an unanswered charge (the app reopened, InfinitePay came back here)
 * opens on its question.
 *
 * @example const charges = useSaleCharges({ draft, change, finish, today })
 */
export function useSaleCharges(input: {
  draft: SaleDraft
  change: ChangeSaleDraft
  finish: () => void
  today: string
  /** She is dealing with a charge: what the last send said is old news. */
  onCharging: () => void
}): SaleCharges {
  const { draft, change, today } = input
  const waiting = unansweredIndex(draft.payments)
  const charging = useOverlayTask<ChargeTask>(
    waiting === -1 ? null : { index: waiting, kind: "answer" }
  )
  const releasing = useOverlayTask<ReleaseTask>()
  const { onPhone } = useChargeServices()
  const notify = useShowToast()
  const steps = useChargeStep({ draft, change })

  const amountOf = (index: number) =>
    rowAmountCents(forgetCharge(draft.payments, index), index, saleTotal(draft))
  const resolve = (index: number) => {
    input.onCharging()
    charging.start({ index, kind: "answer" })
  }
  const release = (index: number, kind: "release" | "recharge") => {
    const key = rowCharge(draft.payments[index])?.key
    if (key) releasing.start({ kind, key })
  }
  const charge = (index: number) => {
    input.onCharging()
    steps.create.reset()
    charging.start({ index, kind: "start" })
    // Debit has nothing to choose: straight to the link.
    if (draft.payments[index]?.method === "debit_card")
      steps.prepare(index, amountOf(index), 1)
  }
  const approved = (cents: number) => {
    charging.overlay.onOpenChange(false)
    notify({
      tone: "success",
      title: `Cartão aprovado: ${formatBrl(cents)}. Agora finalize a venda.`,
    })
  }
  const task = charging.task
  const row = task ? draft.payments[task.index] : undefined
  return {
    unanswered:
      waiting === -1
        ? null
        : {
            opened: rowCharge(draft.payments[waiting])?.opened ?? false,
            onAnswer: () => resolve(waiting),
          },
    rows: {
      offered: onPhone,
      problemOf: (index) => chargeProblem(draft, index, today),
      onCharge: charge,
      onResolve: resolve,
      onRelease: (index) => release(index, "release"),
    },
    onRecharge: (index) => release(index, "recharge"),
    onDiscard: () => releasing.start({ kind: "discard" }),
    overlay: (
      <>
        {task && (
          <ChargeOverlay
            key={charging.key}
            {...charging.overlay}
            task={task}
            row={row}
            amountCents={amountOf(task.index)}
            problem={chargeProblem(draft, task.index, today)}
            steps={steps}
            onApproved={() =>
              approved(rowCharge(row)?.amountCents ?? amountOf(task.index))
            }
          />
        )}
        {releasing.task && (
          <ChargeReleaseOverlay
            key={`release-${releasing.key}`}
            {...releasing.overlay}
            task={releasing.task}
            draft={draft}
            change={change}
            onDiscard={input.finish}
          />
        )}
      </>
    ),
  }
}

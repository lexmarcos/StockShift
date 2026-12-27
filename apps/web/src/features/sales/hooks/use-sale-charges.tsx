import { useRef, type ReactNode } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useShowToast } from "@/lib/toasts"
import type { CardCharge } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { ChargeOverlay } from "../components/charge-overlay"
import {
  ChargeReleaseOverlay,
  type ReleaseTask,
} from "../components/charge-release-overlay"
import type { ChargeContext } from "../components/charge-row"
import { useChargeServices } from "../components/charge-services"
import {
  chargeAmount,
  missingBeforeSale,
  missingOnceApproved,
  otherMoneyWords,
  rowToCharge,
} from "../utils/charge-next"
import { unansweredIndex } from "../utils/charge-rows"
import { rowStatusOf } from "../utils/charge-state"
import { chargeProblem, installmentsProblem } from "../utils/charge-terms"
import type { SaleDraft } from "../utils/sale-draft"
import { cardInstallmentsOf, rowCharge } from "../utils/sale-money"
import type { ChargedSale, ChargeTask } from "./use-charge-flow"
import { useChargeStep } from "./use-charge-step"
import type { ChangeSaleDraft, SettleSaleDraft } from "./use-sale-draft"

export type SaleCharges = {
  /** A charge waits for her answer: the sale is locked until she gives it. */
  unanswered: { opened: boolean; onAnswer: () => void } | null
  /**
   * The card to charge next, the screen's main action; null when the sale
   * can go. `onCharge` answers whether it started: false = something else
   * stops the sale.
   */
  next: { amountCents: number; onCharge: () => boolean } | null
  /** For the payment rows. */
  rows: ChargeContext
  /** The total got lower than the card paid: give it back, charge again. */
  onRecharge: (index: number) => void
  onDiscard: () => void
  /** The one overlay of these tasks: render it once. */
  overlay: ReactNode
}

type Input = {
  draft: SaleDraft
  change: ChangeSaleDraft
  settle: SettleSaleDraft
  finish: () => void
  today: string
  /** She tried to go on: what is missing is said. */
  tried: boolean
  /** She is dealing with a charge: what the last send said is old news. */
  onCharging: () => void
  /** Back on the sale with something missing: says it and takes her there. */
  onMissing: () => void
  /** "Finalizar venda", which "Sim, aprovou" also does. */
  sale: {
    pending: boolean
    submit: (draft: SaleDraft, onFailed: () => void) => void
  }
}

/** Why card row `index` can't be charged as it is, or null. */
function rowProblem(
  draft: SaleDraft,
  index: number,
  today: string
): string | null {
  const count = cardInstallmentsOf(draft.payments[index]) ?? 1
  return (
    chargeProblem(draft, index, today) ??
    installmentsProblem(chargeAmount(draft, index), count)
  )
}

/** The overlay of a charge, and going back from it to what the sale lacks. */
function useChargingTask(draft: SaleDraft, onMissing: () => void) {
  const waiting = unansweredIndex(draft.payments)
  const charging = useOverlayTask<ChargeTask>(
    waiting === -1 ? null : { index: waiting }
  )
  const wentBack = useRef(false)
  return {
    ...charging,
    start: (index: number) => {
      wentBack.current = false
      charging.start({ index })
    },
    close: () => charging.overlay.onOpenChange(false),
    /** Closing gives the focus back to the page: the problem takes it after. */
    goBack: () => {
      wentBack.current = true
      charging.overlay.onOpenChange(false)
      onMissing()
    },
    overlay: {
      ...charging.overlay,
      onClosed: () => {
        charging.overlay.onClosed()
        if (wentBack.current) onMissing()
        wentBack.current = false
      },
    },
  }
}

/**
 * What her answer does to the sale: "Sim" finishes it when nothing is
 * missing (and the button said so), else goes back to it, on what is. The
 * draft it judges and sends is the one on the device once the approval was
 * saved there: the two requests can't disagree, and nothing between them
 * can lose the approval.
 */
function useChargedSale(
  input: Input,
  { goBack, close }: { goBack: () => void; close: () => void }
) {
  const { today, sale } = input
  const { onPhone } = useChargeServices()
  const navigate = useNavigate()
  const notify = useShowToast()
  const missingOf = (draft: SaleDraft) =>
    missingBeforeSale(draft, onPhone, today)

  const approved = (
    charge: CardCharge,
    saved: SaleDraft | null,
    finish: boolean
  ) => {
    if (saved === null) {
      // Finished from another tab meanwhile: that sale is the answer.
      close()
      if (charge.sale_id)
        void navigate(paths.sales.sale.getHref(charge.sale_id), {
          replace: true,
        })
      return
    }
    // It paid another sale: the overlay says which.
    if (rowStatusOf(charge) === "used") return
    const missing = missingOf(saved)
    if (finish && missing === null) return sale.submit(saved, goBack)
    // Nothing missing: the overlay offers "Finalizar venda".
    if (missing === null) return
    notify({
      tone: "success",
      title: `Cartão aprovado: ${formatBrl(charge.amount_cents)}. ${missing}`,
    })
    goBack()
  }

  /** For the charge of row `index`. */
  return (index: number): ChargedSale => {
    const { draft } = input
    const key = rowCharge(draft.payments[index])?.key
    return {
      missing: key ? missingOnceApproved(draft, key, onPhone, today) : null,
      otherMoney: otherMoneyWords(draft),
      finishing: sale.pending,
      onApproved: approved,
      onFinish: () => sale.submit(draft, goBack),
      onBack: goBack,
    }
  }
}

/**
 * InfinitePay's part of "Nova venda": charging a card row, answering the
 * question (which finishes the sale when nothing else is missing), taking a
 * charge off and dropping the sale. A screen that opens with an unanswered
 * charge (the app reopened, InfinitePay came back here) opens on its
 * question.
 *
 * @example const charges = useSaleCharges({ draft, change, settle, finish, today, tried, onCharging, onMissing, sale })
 */
export function useSaleCharges(input: Input): SaleCharges {
  const { draft, change, settle, today } = input
  const waiting = unansweredIndex(draft.payments)
  const charging = useChargingTask(draft, input.onMissing)
  const releasing = useOverlayTask<ReleaseTask>()
  const { onPhone } = useChargeServices()
  const steps = useChargeStep({ draft, change, settleDraft: settle })
  const chargedSale = useChargedSale(input, charging)
  const toCharge = rowToCharge(draft, onPhone)

  const resolve = (index: number) => {
    input.onCharging()
    steps.create.reset()
    charging.start(index)
  }
  const release = (index: number, kind: "release" | "recharge") => {
    const key = rowCharge(draft.payments[index])?.key
    if (key) releasing.start({ kind, key })
  }
  /** Straight to the link: amount and installments were chosen on the row. */
  const charge = (index: number): boolean => {
    if (rowProblem(draft, index, today) !== null) return false
    const count = cardInstallmentsOf(draft.payments[index]) ?? 1
    resolve(index)
    steps.prepare(index, chargeAmount(draft, index), count)
    return true
  }
  /** What the row to charge says after a try; the rest is said elsewhere. */
  const problemAt = () => {
    if (!input.tried || toCharge === -1) return null
    const missing = missingBeforeSale(draft, onPhone, today)
    const elsewhere = missingBeforeSale(draft, false, today)
    if (missing === null || elsewhere !== null) return null
    return {
      index: toCharge,
      text: rowProblem(draft, toCharge, today) ?? missing,
    }
  }
  const { task } = charging
  return {
    unanswered:
      waiting === -1
        ? null
        : {
            opened: rowCharge(draft.payments[waiting])?.opened ?? false,
            onAnswer: () => resolve(waiting),
          },
    next:
      toCharge === -1
        ? null
        : {
            amountCents: chargeAmount(draft, toCharge),
            onCharge: () => charge(toCharge),
          },
    rows: {
      offered: onPhone,
      problem: problemAt(),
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
            row={draft.payments[task.index]}
            amountCents={chargeAmount(draft, task.index)}
            problem={chargeProblem(draft, task.index, today)}
            steps={steps}
            sale={chargedSale(task.index)}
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

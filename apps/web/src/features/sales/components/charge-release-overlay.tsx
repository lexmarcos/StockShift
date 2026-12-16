import { useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useAnswerCardCharge } from "../api/answer-card-charge"
import { refreshCharges } from "../hooks/use-charge-step"
import type { ChangeSaleDraft } from "../hooks/use-sale-draft"
import { releaseCharge, settleCharge } from "../utils/charge-rows"
import type { RowCharge } from "../utils/charge-state"
import { salesErrorMessage } from "../utils/describe-sales-error"
import type { SaleDraft } from "../utils/sale-draft"
import { rowCharge } from "../utils/sale-money"
import {
  ChargeChoices,
  DECLINE_CHOICE,
  REFUND_CHOICE,
  type ChargeChoice,
} from "./charge-choices"

/**
 * - `release`: take this approved charge off the sale;
 * - `recharge`: the total got lower: give it back and charge again;
 * - `discard`: drop the whole sale, each approved charge asked first.
 */
export type ReleaseTask =
  | { kind: "release" | "recharge"; key: string }
  | { kind: "discard" }

type Props = OverlayTaskProps & {
  task: ReleaseTask
  draft: SaleDraft
  change: ChangeSaleDraft
  /** Drops the draft: the next sale starts clean. */
  onDiscard: () => void
}

function approvedCharges(draft: SaleDraft): RowCharge[] {
  return draft.payments.flatMap((row) => {
    const charge = rowCharge(row)
    return charge?.status === "approved" ? [charge] : []
  })
}

/** The charge being asked about: the task's, or the first left in the sale. */
function useAskedCharge({ task, draft }: Props): RowCharge | null {
  const approved = approvedCharges(draft)
  const now =
    task.kind === "discard"
      ? approved[0]
      : approved.find((charge) => charge.key === task.key)
  // Kept on screen while the overlay closes, after its row is gone.
  const [last, setLast] = useState(now ?? null)
  if (now && now.key !== last?.key) setLast(now)
  return now ?? last
}

/**
 * Taking off a sale what InfinitePay already charged, or dropping a sale.
 * StockShift can't move the money, so it says it was charged and asks what
 * happens to it: given back (in InfinitePay's app), kept for another sale
 * (it stays in "Cobranças sem venda"), or never approved at all.
 *
 * @example <ChargeReleaseOverlay {...overlay} task={{ kind: "discard" }} draft={draft} change={change} onDiscard={finish} />
 */
export function ChargeReleaseOverlay(props: Props) {
  const charge = useAskedCharge(props)
  return charge ? (
    <ReleaseCharge {...props} charge={charge} />
  ) : (
    <DiscardSale {...props} />
  )
}

function useRelease(props: Props & { charge: RowCharge }) {
  const { task, draft, change, charge } = props
  const answer = useAnswerCardCharge()
  const left = approvedCharges(draft).filter((each) => each.key !== charge.key)
  const done = () => {
    if (task.kind === "discard" && left.length > 0) return
    props.onOpenChange(false)
    if (task.kind === "discard") props.onDiscard()
  }
  const takeOff = () => {
    change((d) => ({ ...d, payments: releaseCharge(d.payments, charge.key) }))
    done()
  }
  const send = (say: "refund" | "decline") => {
    if (charge.id === null) return
    answer.mutate(
      { id: charge.id, answer: say },
      {
        onSuccess: (now) => {
          // A row that stays says what became of it, until it is paid anew.
          const stays =
            task.kind === "recharge" ||
            (task.kind === "release" && say === "decline")
          if (!stays) return takeOff()
          change((d) => ({
            ...d,
            payments: settleCharge(d.payments, charge.key, now),
          }))
          done()
        },
        onError: () => void refreshCharges({ draft, change }),
      }
    )
  }
  return { answer, send, takeOff }
}

const TITLES: Record<ReleaseTask["kind"], (amount: string) => string> = {
  release: (amount) => `Tirar a cobrança de ${amount}?`,
  recharge: (amount) => `Devolver ${amount}?`,
  discard: () => "Descartar a venda?",
}

function ReleaseCharge(props: Props & { charge: RowCharge }) {
  const keep = useRef<HTMLButtonElement>(null)
  const { answer, send, takeOff } = useRelease(props)
  const amount = formatBrl(props.charge.amountCents)
  const sending = answer.isPending ? answer.variables.answer : null
  const choices: ChargeChoice[] = [
    {
      ...REFUND_CHOICE,
      pending: sending === "refund",
      onChoose: () => send("refund"),
    },
    {
      label: "Deixar para outra venda",
      hint: "A cobrança fica em Vendas › Cobranças sem venda.",
      onChoose: takeOff,
    },
    {
      ...DECLINE_CHOICE,
      pending: sending === "decline",
      onChoose: () => send("decline"),
    },
  ]
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title={TITLES[props.task.kind](amount)}
      description={`O cartão do cliente já foi cobrado: ${amount} no InfinitePay. O StockShift não devolve o dinheiro sozinho.`}
      initialFocus={keep}
      footer={
        <Button ref={keep} size="lg" onClick={() => props.onOpenChange(false)}>
          Manter na venda
        </Button>
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {answer.error && (
          <ErrorAlert message={salesErrorMessage(answer.error)} />
        )}
        <ChargeChoices choices={choices} disabled={answer.isPending} />
      </div>
    </ResponsiveOverlay>
  )
}

/** Nothing charged: only what was read and typed is lost. */
function DiscardSale(props: Props) {
  const keep = useRef<HTMLButtonElement>(null)
  const [count] = useState(props.draft.lines.length)
  const discard = () => {
    props.onOpenChange(false)
    props.onDiscard()
  }
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title="Descartar a venda?"
      description={`${unitCount(count)} ${count === 1 ? "sai" : "saem"} desta venda e ${count === 1 ? "continua" : "continuam"} no estoque.`}
      initialFocus={keep}
      footer={
        <>
          <Button variant="destructive" size="lg" onClick={discard}>
            Descartar venda
          </Button>
          <Button
            ref={keep}
            variant="outline"
            size="lg"
            onClick={() => props.onOpenChange(false)}
          >
            Manter venda
          </Button>
        </>
      }
    >
      {null}
    </ResponsiveOverlay>
  )
}

import { useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { useShowToast } from "@/lib/toasts"
import type { CardCharge } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

import {
  useAnswerCardCharge,
  type ChargeAnswer,
} from "../api/answer-card-charge"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { cardWords } from "../utils/payment-methods"
import { ChargeChoices, DECLINE_CHOICE, REFUND_CHOICE } from "./charge-choices"
import {
  ChargeAnswers,
  ChargeCodesNote,
  CHARGE_QUESTION,
  WhyAsked,
} from "./charge-question"

type Props = OverlayTaskProps & {
  charge: CardCharge
  /** Puts it in the sale open on this device; a string says why it can't. */
  onUse: (charge: CardCharge) => string | null
}

const DONE: Record<"decline" | "refund", string> = {
  decline: "Cobrança marcada como não aprovada",
  refund: "Anotado: o dinheiro foi devolvido",
}

/**
 * One charge without a sale: the question while nobody answered it, then
 * (approved) what becomes of the money: a sale, or back to the customer.
 * "Sim, aprovou" goes on to those choices in place.
 *
 * @example <ChargeTaskOverlay {...overlay} charge={charge} onUse={use} />
 */
export function ChargeTaskOverlay(props: Props) {
  const body = useRef<HTMLDivElement>(null)
  const notify = useShowToast()
  const [charge, setCharge] = useState(props.charge)
  const [problem, setProblem] = useState<string | null>(null)
  const answer = useAnswerCardCharge()
  const send = (say: ChargeAnswer) =>
    answer.mutate(
      { id: charge.id, answer: say },
      {
        onSuccess: (now) => {
          if (say === "approve") return setCharge(now)
          notify({ tone: "success", title: DONE[say] })
          props.onOpenChange(false)
        },
      }
    )
  const open = charge.status === "open"
  const sending = answer.isPending ? answer.variables.answer : null
  const failure = problem ?? (answer.error && salesErrorMessage(answer.error))
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title={open ? CHARGE_QUESTION : "O que fazer com esta cobrança?"}
      description={`${formatBrl(charge.amount_cents)} · ${cardWords(charge.method, charge.installments)} · ${formatMoment(charge.created_at)}`}
      initialFocus={body}
      footer={
        open ? (
          <ChargeAnswers
            approveLabel="Sim, aprovou"
            pending={sending === "refund" ? null : sending}
            onAnswer={send}
          />
        ) : (
          <Button
            variant="outline"
            size="lg"
            onClick={() => props.onOpenChange(false)}
          >
            Deixar para depois
          </Button>
        )
      }
    >
      <div
        ref={body}
        tabIndex={-1}
        className="flex flex-col gap-4 pb-4 outline-none"
      >
        {failure && <ErrorAlert message={failure} />}
        {open ? (
          <>
            <WhyAsked />
            <ChargeCodesNote charge={charge} />
            <p className="text-base text-muted-foreground">
              Se não lembra, confira nas vendas do app do InfinitePay. Se outra
              pessoa está cobrando agora, deixe que ela responda.
            </p>
          </>
        ) : (
          <>
            <p className="text-base text-muted-foreground">
              Se a venda ficou aberta em outro aparelho, ou no StockShift
              instalado neste celular, abra-a por lá e toque em “Finalizar
              venda”.
            </p>
            <ChargeChoices
              disabled={answer.isPending}
              choices={[
                {
                  label: "Usar numa venda",
                  hint: "Entra como pagamento na venda aberta neste aparelho, ou numa nova.",
                  onChoose: () => setProblem(props.onUse(charge)),
                },
                {
                  ...REFUND_CHOICE,
                  pending: sending === "refund",
                  onChoose: () => send("refund"),
                },
                {
                  ...DECLINE_CHOICE,
                  pending: sending === "decline",
                  onChoose: () => send("decline"),
                },
              ]}
            />
          </>
        )}
      </div>
    </ResponsiveOverlay>
  )
}

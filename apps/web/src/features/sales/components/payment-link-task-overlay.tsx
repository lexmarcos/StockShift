import { useRef, type ReactNode } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import type { PaymentLink } from "@/types/api"
import { formatShortMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

import type { LinkMethod } from "../api/answer-payment-link"
import type { LinkActions, LinkTask } from "../hooks/use-payment-link-actions"
import { linkStage } from "../utils/payment-link-words"

type Question = { title: string; description: string; more?: string }

function giveUpQuestion(link: PaymentLink): Question {
  const stage = linkStage(link)
  if (stage === "expired")
    return {
      title: "O link não foi pago?",
      description:
        link.url === null
          ? "Ele não chegou a ter endereço: o cliente não teve como pagar."
          : "Confira antes no app do InfinitePay. Se o pagamento aparecer depois, você ainda acha este link em “Desistências”.",
    }
  return {
    title: "Desistir do link?",
    description: "Os itens voltam a ficar livres para venda.",
    more:
      link.url === null
        ? undefined
        : `O InfinitePay não cancela links: o cliente ainda consegue pagar até ${formatShortMoment(link.expires_at)}. Avise o cliente para não pagar.`,
  }
}

function questionOf(task: LinkTask, link: PaymentLink): Question {
  const amount = formatBrl(link.total_cents)
  if (task === "confirm")
    return {
      title: "Como o cliente pagou?",
      description: `Confira antes no app do InfinitePay se o pagamento de ${amount} aparece lá e como ele foi feito.`,
    }
  if (task === "give-up") return giveUpQuestion(link)
  return {
    title: `Já devolveu ${amount} ao cliente?`,
    description:
      "Devolva antes no app do InfinitePay. Aqui só fica anotado, e não dá para desfazer.",
  }
}

const METHODS: readonly { method: LinkMethod; label: string }[] = [
  { method: "pix", label: "Pix" },
  { method: "credit_card", label: "Cartão" },
]

/** The two ways, alike on purpose: neither is suggested. */
function MethodButtons({ actions }: { actions: LinkActions }) {
  const { sending } = actions
  const chosen = sending?.answer === "confirm" ? sending.method : null
  return (
    <div className="grid grid-cols-2 gap-2">
      {METHODS.map(({ method, label }) => (
        <PendingButton
          key={method}
          variant="outline"
          pending={sending !== null}
          label={label}
          pendingLabel={chosen === method ? "Marcando" : label}
          onClick={() => actions.send({ answer: "confirm", method })}
        />
      ))}
    </div>
  )
}

function answerButton(task: LinkTask, link: PaymentLink, actions: LinkActions) {
  if (task === "confirm") return <MethodButtons actions={actions} />
  const expired = linkStage(link) === "expired"
  const label =
    task === "refund"
      ? "Já devolvi o dinheiro"
      : expired
        ? "Não foi pago"
        : "Desistir do link"
  return (
    <PendingButton
      variant={task === "refund" || expired ? "default" : "destructive"}
      pending={actions.sending !== null}
      label={label}
      pendingLabel="Anotando"
      onClick={() => actions.send({ answer: task })}
    />
  )
}

/**
 * The question before an answer about a link is recorded: how it was paid,
 * giving it up (the customer may still pay), or the money given back by
 * hand. The focus starts on "Voltar". It closes by itself when the link
 * turns out to have been decided.
 *
 * @example {actions.task && <PaymentLinkTaskOverlay key={actions.taskKey} link={link} task={actions.task} actions={actions} />}
 */
export function PaymentLinkTaskOverlay(props: {
  link: PaymentLink
  task: LinkTask
  actions: LinkActions
}): ReactNode {
  const { link, task, actions } = props
  const back = useRef<HTMLButtonElement>(null)
  const question = questionOf(task, link)
  const content = actions.failure ?? question.more
  return (
    <ResponsiveOverlay
      {...actions.overlay}
      title={question.title}
      description={question.description}
      initialFocus={back}
      footer={
        <>
          {answerButton(task, link, actions)}
          <Button
            ref={back}
            variant="outline"
            size="lg"
            onClick={() => actions.overlay.onOpenChange(false)}
          >
            Voltar
          </Button>
        </>
      }
    >
      {content && (
        <div className="flex flex-col gap-4 pb-4">
          {actions.failure && <ErrorAlert message={actions.failure} />}
          {question.more && <p className="text-base">{question.more}</p>}
        </div>
      )}
    </ResponsiveOverlay>
  )
}

import { useState } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import { useShowToast, type Notice } from "@/lib/toasts"
import type { PaymentLink } from "@/types/api"
import { formatBrl } from "@/utils/money"

import {
  useAnswerPaymentLink,
  type LinkAnswer,
} from "../api/answer-payment-link"
import {
  linkErrorMessage,
  linkMovedOn,
  linksNotConfigured,
  unsoldWords,
} from "../utils/describe-payment-link-error"
import { linkStage, type LinkStage } from "../utils/payment-link-words"

/** The answers asked about in an overlay first. */
export type LinkTask = "confirm" | "give-up" | "refund"

/**
 * Where each answer still makes sense. Elsewhere the link was decided (by
 * this very answer, when its reply got lost): its question closes and its
 * failure has nothing more to say.
 */
const ANSWERED_AT: Record<LinkAnswer["answer"], readonly LinkStage[]> = {
  confirm: ["waiting", "expired", "given-up"],
  "give-up": ["waiting", "no-address", "expired"],
  refund: ["paid"],
  sell: ["paid"],
  url: ["no-address"],
}

/** Every answer may be given again: the API changes nothing the second time. */
const UNCERTAIN =
  "Não deu para confirmar se ficou registrado. Tente de novo: não se repete."

function failureWords(error: unknown): string {
  return outcomeUnknown(error) && !linksNotConfigured(error)
    ? UNCERTAIN
    : linkErrorMessage(error)
}

/** What she hears when an answer was taken; null when the page says it all. */
function doneNotice(
  said: LinkAnswer["answer"],
  before: LinkStage,
  now: PaymentLink
): Notice | null {
  if (now.status === "sold")
    return {
      tone: "success",
      title: `Venda feita: ${formatBrl(now.total_cents)}`,
    }
  if (said === "confirm")
    return {
      tone: "warning",
      title: "Pagamento marcado, mas a venda não foi feita",
    }
  if (said === "give-up")
    return {
      tone: "success",
      title:
        before === "expired"
          ? "Link marcado como não pago"
          : "Você desistiu do link",
    }
  if (said === "refund")
    return { tone: "success", title: "Anotado: o dinheiro foi devolvido" }
  if (said === "url" && now.url !== null)
    return { tone: "success", title: "Link pronto para enviar" }
  return null
}

/** An answer taken that still left things as they were: say so, every time. */
function stillStuck(said: LinkAnswer["answer"], now: PaymentLink) {
  if (said === "sell" && now.status === "paid")
    return now.unsold
      ? `Ainda não deu para fazer a venda. ${unsoldWords(now.unsold)}`
      : "Ainda não deu para fazer a venda."
  if (said === "url" && linkStage(now) === "no-address")
    return "O InfinitePay ainda não deu o endereço."
  return null
}

export type LinkActions = {
  /** What the last answer ended in, for the page (the overlay covers it). */
  notice: string | null
  /** The answer on its way. */
  sending: LinkAnswer | null
  send: (reply: LinkAnswer) => void
  ask: (task: LinkTask) => void
  task: LinkTask | null
  taskKey: number
  overlay: OverlayTaskProps
  /** The last answer's failure, for the overlay. */
  failure: string | null
}

/**
 * Answering a payment link. A refusal because someone else decided
 * meanwhile closes the question and says so: the link is read again and
 * shows as it is now. An answer that got lost may be given again.
 *
 * @example const actions = useLinkActions(link)
 */
export function useLinkActions(link: PaymentLink): LinkActions {
  const answer = useAnswerPaymentLink()
  const notify = useShowToast()
  const [notice, setNotice] = useState<string | null>(null)
  const { task, key, start, overlay } = useOverlayTask<LinkTask>()
  const stage = linkStage(link)
  const send = (reply: LinkAnswer) => {
    setNotice(null)
    answer.mutate(
      { id: link.id, ...reply },
      {
        onSuccess: (now) => {
          overlay.onOpenChange(false)
          setNotice(stillStuck(reply.answer, now))
          const done = doneNotice(reply.answer, stage, now)
          if (done) notify(done)
        },
        onError: (error) => {
          if (!linkMovedOn(error)) return
          overlay.onOpenChange(false)
          setNotice(
            `${linkErrorMessage(error)} Veja abaixo como ele está agora.`
          )
        },
      }
    )
  }
  const failure =
    answer.error &&
    !linkMovedOn(answer.error) &&
    ANSWERED_AT[answer.variables.answer].includes(stage)
      ? failureWords(answer.error)
      : null
  return {
    notice: notice ?? failure,
    sending: answer.isPending ? answer.variables : null,
    send,
    ask: (next) => {
      setNotice(null)
      answer.reset()
      start(next)
    },
    task,
    taskKey: key,
    overlay: {
      ...overlay,
      open: overlay.open && task !== null && ANSWERED_AT[task].includes(stage),
    },
    failure,
  }
}

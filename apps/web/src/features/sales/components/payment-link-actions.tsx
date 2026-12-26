import { Link } from "react-router"

import { CopyButton } from "@/components/copy-button"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import type { PaymentLink } from "@/types/api"

import type { LinkActions, LinkTask } from "../hooks/use-payment-link-actions"
import { linkStage, type LinkStage } from "../utils/payment-link-words"
import { PaymentLinkWhatsapp } from "./payment-link-whatsapp"

type Props = { link: PaymentLink; actions: LinkActions }

/**
 * The link's main action, pinned at the bottom on phones; null when there
 * is none, or when the choice is hers and neither is suggested.
 *
 * @example <Page primaryAction={<PaymentLinkMainAction link={link} actions={actions} />}>
 */
export function PaymentLinkMainAction({ link, actions }: Props) {
  const stage = linkStage(link)
  const pending = actions.sending !== null
  if (stage === "waiting" && link.url)
    return <PaymentLinkWhatsapp link={link} address={link.url} />
  if (stage === "no-address")
    return (
      <PendingButton
        pending={pending}
        label="Tentar gerar de novo"
        pendingLabel="Gerando link"
        onClick={() => actions.send({ answer: "url" })}
      />
    )
  if (stage === "paid")
    return (
      <PendingButton
        pending={pending}
        label="Fazer a venda"
        pendingLabel="Fazendo a venda"
        onClick={() => actions.send({ answer: "sell" })}
      />
    )
  if (stage === "sold" && link.sale_id)
    return (
      <Link
        to={paths.sales.sale.getHref(link.sale_id)}
        className={buttonVariants({ size: "lg" })}
      >
        Ver venda
      </Link>
    )
  return null
}

/** Whether `PaymentLinkMainAction` shows something (the page's bar is there or not). */
export function hasMainAction(link: PaymentLink): boolean {
  const stage = linkStage(link)
  return stage === "sold"
    ? link.sale_id != null
    : ["waiting", "no-address", "paid"].includes(stage)
}

const ANSWERS: Record<LinkStage, readonly { task: LinkTask; label: string }[]> =
  {
    waiting: [
      { task: "confirm", label: "Já foi pago" },
      { task: "give-up", label: "Desistir do link" },
    ],
    "no-address": [{ task: "give-up", label: "Desistir do link" }],
    expired: [
      { task: "confirm", label: "Já foi pago" },
      { task: "give-up", label: "Não foi pago" },
    ],
    "given-up": [{ task: "confirm", label: "O cliente pagou mesmo assim" }],
    paid: [{ task: "refund", label: "Já devolvi o dinheiro" }],
    sold: [],
    refunded: [],
  }

/**
 * The other things to do with the link, under its state: copy the address
 * and say what became of it (each asks first).
 *
 * @example <PaymentLinkAnswers link={link} actions={actions} />
 */
export function PaymentLinkAnswers({ link, actions }: Props) {
  const stage = linkStage(link)
  const answers = ANSWERS[stage]
  if (answers.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {stage === "waiting" && link.url && (
        <CopyButton
          text={link.url}
          label="Copiar link"
          copiedLabel="Link copiado"
        />
      )}
      {answers.map(({ task, label }) => (
        <Button
          key={task}
          variant="outline"
          size="lg"
          disabled={actions.sending !== null}
          onClick={() => actions.ask(task)}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}

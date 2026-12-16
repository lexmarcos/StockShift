import { useId, type ReactNode } from "react"
import { Link } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button, buttonVariants } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { apiErrorMessage } from "@/lib/api-error-message"
import { outcomeUnknown } from "@/lib/outcome-unknown"

import type { ChargeFlow, ReadyCharge } from "../hooks/use-charge-flow"
import { infinitePayLink } from "../utils/charge-link"
import type { RowCharge, RowChargeStatus } from "../utils/charge-state"
import { installmentOptions } from "../utils/charge-terms"
import {
  prepareErrorMessage,
  salesErrorMessage,
} from "../utils/describe-sales-error"
import {
  ChargeAnswers,
  ChargeCodesNote,
  CHARGE_QUESTION,
} from "./charge-question"
import { useChargeServices } from "./charge-services"

/** One step of the overlay: what the shared `ResponsiveOverlay` shows. */
export type Step = {
  name: string
  title: string
  footer: ReactNode
  body: ReactNode
}

const COBRAR = "Cobrar com InfinitePay"
const NEEDS_APP =
  "O InfinitePay precisa estar instalado neste celular, com a conta da loja aberta."

/**
 * Which step the charge is at: terms, preparing, the link, the question
 * (or asking before the same charge opens again), answered.
 *
 * @example const { title, body, footer } = chargeStep(flow)
 */
export function chargeStep(flow: ChargeFlow): Step {
  const { charge, ready } = flow
  if (charge === null || flow.choosing) return termsStep(flow)
  if (charge.status === "approved") return approvedStep(flow)
  if (charge.status !== "open") return deadStep(flow, charge, charge.status)
  if (!ready) return preparingStep(flow, charge)
  if (flow.onPhone && flow.reopening) return reopenStep(flow, ready)
  if (flow.onPhone && (!flow.asked || flow.leaving))
    return linkStep(flow, ready)
  return questionStep(flow, ready)
}

// --- before InfinitePay's app

function termsStep(flow: ChargeFlow): Step {
  const { error } = flow.steps.create
  return {
    name: "terms",
    title: COBRAR,
    footer: (
      <>
        <Button size="lg" onClick={flow.start}>
          Continuar
        </Button>
        <Button variant="outline" size="lg" onClick={flow.close}>
          Cancelar
        </Button>
      </>
    ),
    body: (
      <>
        {error && !outcomeUnknown(error) && (
          <ErrorAlert message={prepareErrorMessage(error)} />
        )}
        {flow.method === "credit_card" ? (
          <InstallmentsField flow={flow} />
        ) : (
          <p className="text-base">No débito, o valor sai de uma vez.</p>
        )}
      </>
    ),
  }
}

function InstallmentsField({ flow }: { flow: ChargeFlow }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Parcelas</Label>
      <ResponsiveSelect
        id={id}
        options={installmentOptions(flow.amountCents)}
        value={String(flow.count)}
        placeholder="Quantas parcelas"
        onValueChange={(value) => {
          if (value) flow.setCount(Number(value))
        }}
      />
    </div>
  )
}

function preparingStep(flow: ChargeFlow, charge: RowCharge): Step {
  const { create } = flow.steps
  if (create.isPending)
    return {
      name: "preparing",
      title: COBRAR,
      footer: null,
      body: (
        <output className="flex items-center gap-2 text-base">
          <Spinner />
          Preparando a cobrança…
        </output>
      ),
    }
  const why = create.error
    ? apiErrorMessage(create.error)
    : "A cobrança não ficou pronta."
  const giveUp = () => {
    flow.close()
    flow.steps.forget(charge.key)
  }
  return {
    name: "unprepared",
    title: COBRAR,
    footer: (
      <>
        <Button size="lg" onClick={() => flow.steps.prepareAgain(flow.index)}>
          Tentar de novo
        </Button>
        <Button variant="outline" size="lg" onClick={giveUp}>
          Desistir da cobrança
        </Button>
      </>
    ),
    body: <ErrorAlert message={`${why} Nada foi cobrado do cartão ainda.`} />,
  }
}

// --- InfinitePay's app, and back

/**
 * The link itself, always ready: iPhones only open another app from the
 * tap. Opening is saved before the browser follows it; a second tap while
 * leaving opens nothing.
 */
function OpenLink(props: {
  flow: ChargeFlow
  charge: ReadyCharge
  label: string
}) {
  const { flow, charge } = props
  const { origin } = useChargeServices()
  const method = flow.method ?? "credit_card"
  return (
    <a
      href={infinitePayLink({ ...charge, method }, origin)}
      className={buttonVariants({ size: "lg" })}
      onClick={(event) => {
        if (flow.leaving) return event.preventDefault()
        flow.steps.opened(charge.key)
        flow.setLeaving(true)
      }}
    >
      {props.label}
    </a>
  )
}

function linkStep(flow: ChargeFlow, charge: ReadyCharge): Step {
  // Never opened: nothing can have been charged.
  const cancel = () =>
    flow.steps.reply(charge, "decline", () => {
      flow.close()
      flow.steps.forget(charge.key)
    })
  return {
    name: "link",
    title: "Cobrança pronta",
    footer: (
      <>
        <OpenLink flow={flow} charge={charge} label="Abrir InfinitePay" />
        <PendingButton
          variant="outline"
          pending={flow.steps.answer.isPending}
          label="Cancelar cobrança"
          pendingLabel="Cancelando"
          onClick={cancel}
        />
      </>
    ),
    body: (
      <>
        <AnswerFailure flow={flow} />
        <p className="text-base">
          Abra o InfinitePay, aproxime o cartão do cliente e depois volte aqui
          para dizer se aprovou.
        </p>
        <p className="text-base text-muted-foreground">{NEEDS_APP}</p>
      </>
    ),
  }
}

function questionStep(flow: ChargeFlow, charge: ReadyCharge): Step {
  const { answer } = flow.steps
  const sending = answer.isPending ? answer.variables.answer : null
  return {
    name: "question",
    title: CHARGE_QUESTION,
    footer: (
      <ChargeAnswers
        pending={sending === "refund" ? null : sending}
        onAnswer={(say) =>
          say === "approve"
            ? flow.approve()
            : flow.steps.reply(charge, "decline")
        }
      />
    ),
    body: (
      <>
        <AnswerFailure flow={flow} />
        <ChargeCodesNote charge={flow.watched} />
        {flow.onPhone && <DidNotOpen flow={flow} />}
      </>
    ),
  }
}

/** Why her answer wasn't taken; saying the same again is always safe. */
function AnswerFailure({ flow }: { flow: ChargeFlow }) {
  const { error } = flow.steps.answer
  if (!error) return null
  const message = outcomeUnknown(error)
    ? `${apiErrorMessage(error)} Sua resposta ainda não foi guardada.`
    : salesErrorMessage(error)
  return <ErrorAlert message={message} />
}

function DidNotOpen({ flow }: { flow: ChargeFlow }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-2 rounded-2xl border px-4 py-3"
    >
      <h3 id={id} className="text-base font-medium">
        Não abriu?
      </h3>
      <p className="text-base text-muted-foreground">{NEEDS_APP}</p>
      <Button
        variant="outline"
        size="lg"
        className="self-start"
        onClick={() => flow.setReopening(true)}
      >
        Abrir de novo
      </Button>
    </section>
  )
}

/** The same charge may already have taken the money: ask before opening it again. */
function reopenStep(flow: ChargeFlow, charge: ReadyCharge): Step {
  return {
    name: "reopen",
    title: "Cobrar de novo?",
    footer: (
      <>
        <OpenLink flow={flow} charge={charge} label="Abrir InfinitePay" />
        <Button
          variant="outline"
          size="lg"
          onClick={() => flow.setReopening(false)}
        >
          Voltar
        </Button>
      </>
    ),
    body: (
      <p className="text-base">
        Se o cliente já aproximou o cartão, confira no InfinitePay antes de
        cobrar de novo.
      </p>
    ),
  }
}

// --- answered

function approvedStep(flow: ChargeFlow): Step {
  return {
    name: "approved",
    title: "Cobrança aprovada",
    footer: (
      <Button size="lg" onClick={flow.close}>
        Voltar à venda
      </Button>
    ),
    body: <p className="text-base">Agora finalize a venda.</p>,
  }
}

type DeadStatus = Exclude<RowChargeStatus, "open" | "approved">

const DEAD_WORDS: Record<DeadStatus, { title: string; body: string }> = {
  declined: {
    title: "O cartão não aprovou",
    body: "Este pagamento ainda não foi feito.",
  },
  refunded: {
    title: "O dinheiro já foi devolvido",
    body: "Esta cobrança foi marcada como devolvida e não paga mais a venda.",
  },
  used: {
    title: "Esta cobrança já pagou outra venda",
    body: "Cada cobrança do InfinitePay paga uma venda só.",
  },
}

/** Declined, given back or used elsewhere: charge again or pay another way. */
function deadStep(
  flow: ChargeFlow,
  charge: RowCharge,
  status: DeadStatus
): Step {
  const changeMethod = () => {
    flow.close()
    flow.steps.forget(charge.key)
  }
  return {
    name: "dead",
    title: DEAD_WORDS[status].title,
    footer: (
      <>
        {flow.onPhone && (
          <Button
            size="lg"
            disabled={flow.problem !== null}
            onClick={flow.retry}
          >
            Cobrar de novo
          </Button>
        )}
        <Button variant="outline" size="lg" onClick={changeMethod}>
          Mudar a forma de pagamento
        </Button>
        {status === "declined" && (
          <PendingButton
            variant="ghost"
            pending={flow.steps.answer.isPending}
            label="Toquei errado: aprovou"
            pendingLabel="Guardando"
            onClick={flow.approve}
          />
        )}
      </>
    ),
    body: (
      <>
        <AnswerFailure flow={flow} />
        <p className="text-base">{DEAD_WORDS[status].body}</p>
        {flow.onPhone && flow.problem && (
          <p className="text-base">Para cobrar de novo: {flow.problem}</p>
        )}
        {charge.saleId && (
          <Link
            to={paths.sales.sale.getHref(charge.saleId)}
            className="self-start text-base text-link underline-offset-4 hover:underline"
          >
            Ver a venda
          </Link>
        )}
      </>
    ),
  }
}

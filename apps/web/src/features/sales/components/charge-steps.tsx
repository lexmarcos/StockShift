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
import { formatBrl } from "@/utils/money"

import type { ChargeFlow, ReadyCharge } from "../hooks/use-charge-flow"
import { infinitePayLink } from "../utils/charge-link"
import type { RowCharge, RowChargeStatus } from "../utils/charge-state"
import { installmentOptions, installmentsWords } from "../utils/charge-terms"
import {
  prepareErrorMessage,
  salesErrorMessage,
} from "../utils/describe-sales-error"
import {
  ChargeAnswers,
  ChargeCodesNote,
  CHARGE_QUESTION,
  WhyAsked,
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
 * Which step the charge is at: refused, preparing, the link, the question
 * (or asking before the same charge opens again), answered, or its sale on
 * the way.
 *
 * @example const { title, body, footer } = chargeStep(flow)
 */
export function chargeStep(flow: ChargeFlow): Step {
  const { charge, ready } = flow
  if (charge === null) return refusedStep(flow)
  // Her answer on its way: the question keeps showing it, even when the
  // charge read meanwhile already has it.
  const answering = flow.steps.answer.isPending && ready !== null
  if (charge.status === "approved" && !answering) return approvedStep(flow)
  if (charge.status !== "open" && charge.status !== "approved")
    return deadStep(flow, charge, charge.status)
  if (!ready) return preparingStep(flow, charge)
  if (flow.onPhone && flow.reopening) return reopenStep(flow, ready)
  if (flow.onPhone && (!flow.asked || flow.leaving))
    return linkStep(flow, ready)
  return questionStep(flow, ready)
}

// --- before InfinitePay's app

/** The API refused the charge: nothing was made, so it can be asked again. */
function refusedStep(flow: ChargeFlow): Step {
  const { error } = flow.steps.create
  return {
    name: "refused",
    title: COBRAR,
    // Without an error it is only closing, its row already gone.
    footer: error && (
      <>
        <Button size="lg" onClick={flow.chargeAgain}>
          Tentar de novo
        </Button>
        <Button variant="outline" size="lg" onClick={flow.close}>
          Voltar à venda
        </Button>
      </>
    ),
    body: error && <ErrorAlert message={prepareErrorMessage(error)} />,
  }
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

/** What the app will be asked for: "R$ 69,90 no crédito, em 3x de R$ 23,30". */
function chargeWords(method: ChargeFlow["method"], charge: RowCharge): string {
  const amount = formatBrl(charge.amountCents)
  if (method === "debit_card") return `${amount} no débito`
  const terms = installmentsWords(charge.amountCents, charge.installments)
  return `${amount} no crédito, em ${charge.installments > 1 ? terms : "1x"}`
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
        <p className="text-xl font-medium tabular-nums">
          {chargeWords(flow.method, charge)}
        </p>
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
  const finishes = flow.sale.missing === null
  return {
    name: "question",
    title: CHARGE_QUESTION,
    footer: (
      <ChargeAnswers
        approveLabel={
          finishes
            ? "Sim, aprovou: finalizar venda"
            : "Sim, aprovou: voltar à venda"
        }
        pending={sending === "refund" ? null : sending}
        onAnswer={(say) =>
          say === "approve"
            ? flow.approve(finishes)
            : flow.steps.reply(charge, "decline")
        }
      />
    ),
    body: (
      <>
        <AnswerFailure flow={flow} />
        <WhyAsked />
        <WhatYesDoes flow={flow} />
        <ChargeCodesNote charge={flow.watched} />
        {flow.onPhone && <DidNotOpen flow={flow} />}
      </>
    ),
  }
}

/** What "Sim" does to the sale, before she taps it. */
function WhatYesDoes({ flow }: { flow: ChargeFlow }) {
  const { missing, otherMoney } = flow.sale
  if (missing !== null)
    return <p className="text-base">A venda continua aberta. {missing}</p>
  return (
    <>
      {otherMoney && (
        <p className="text-base">
          A venda também recebe {otherMoney}: confira antes.
        </p>
      )}
      <p className="text-base">
        “Sim” finaliza a venda: se for engano, só cancelando a venda.
      </p>
    </>
  )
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

/** Approved: its sale is on the way, waits for one tap, or lacks something. */
function approvedStep(flow: ChargeFlow): Step {
  const { missing, finishing } = flow.sale
  if (finishing)
    return {
      name: "finishing",
      title: "Cobrança aprovada",
      footer: null,
      body: (
        <output className="flex items-center gap-2 text-base">
          <Spinner />
          Finalizando a venda…
        </output>
      ),
    }
  return {
    name: "approved",
    title: "Cobrança aprovada",
    footer: (
      <>
        {missing === null && (
          <Button size="lg" onClick={flow.sale.onFinish}>
            Finalizar venda
          </Button>
        )}
        <Button
          variant={missing === null ? "outline" : "default"}
          size="lg"
          onClick={missing === null ? flow.close : flow.sale.onBack}
        >
          Voltar à venda
        </Button>
      </>
    ),
    body: (
      <p className="text-base">
        {missing ?? "O cartão já foi cobrado. Falta só finalizar a venda."}
      </p>
    ),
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

/** "Cobrar de novo: R$ 69,90 em 3x": all of it, since nothing else is asked. */
function chargeAgainLabel(flow: ChargeFlow): string {
  if (flow.problem !== null) return "Cobrar de novo"
  const amount = formatBrl(flow.amountCents)
  return flow.method === "credit_card"
    ? `Cobrar de novo: ${amount} em ${flow.count}x`
    : `Cobrar de novo: ${amount}`
}

/** The number she chose, already filled in: only to change it before charging again. */
function InstallmentsField({ flow }: { flow: ChargeFlow }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Em quantas vezes?</Label>
      <ResponsiveSelect
        id={id}
        options={installmentOptions(flow.amountCents)}
        value={String(flow.count)}
        placeholder="Quantas vezes"
        onValueChange={(value) => {
          if (value) flow.setCount(Number(value))
        }}
      />
    </div>
  )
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
            onClick={flow.chargeAgain}
          >
            {chargeAgainLabel(flow)}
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
            // Only undoes the answer: finishing is the next step's button.
            onClick={() => flow.approve(false)}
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
        {flow.onPhone && !flow.problem && flow.method === "credit_card" && (
          <InstallmentsField flow={flow} />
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

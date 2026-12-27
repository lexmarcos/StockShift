import { useEffect, useRef, type ReactNode, type RefObject } from "react"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { formatBrl } from "@/utils/money"

import {
  useChargeFlow,
  type ChargeFlow,
  type ChargeFlowInput,
} from "../hooks/use-charge-flow"
import { cardWords } from "../utils/payment-methods"
import { chargeStep } from "./charge-steps"

/**
 * "R$ 100,00 · Cartão de crédito em 3x": what the charge takes, or took (a
 * dead one's own: what charging again takes is on its button).
 */
function summary(flow: ChargeFlow): string {
  const { charge, method } = flow
  const terms = charge ?? {
    amountCents: flow.amountCents,
    installments: flow.count,
  }
  const words = cardWords(method ?? "credit_card", terms.installments)
  return `${formatBrl(terms.amountCents)} · ${words}`
}

/**
 * Each step takes the focus as it appears: the button pressed on the last
 * one is gone, and nothing on the new one is chosen for her.
 */
function StepBody(props: {
  focusRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  const { focusRef } = props
  useEffect(() => focusRef.current?.focus(), [focusRef])
  return (
    <div
      ref={focusRef}
      tabIndex={-1}
      className="flex flex-col gap-6 pb-4 outline-none"
    >
      {props.children}
    </div>
  )
}

/**
 * "Cobrar com InfinitePay", one full-screen flow on phones: the link that
 * opens InfinitePay's app once the charge is registered (amount and
 * installments are the row's), then the question only she can answer,
 * whose "Sim" also finishes a sale that lacks nothing else. What it
 * shows comes from the draft's row, so closing it, a reload or coming back
 * to the app hours later lands on the same step.
 *
 * @example <ChargeOverlay {...overlay} task={task} row={row} amountCents={10_000} problem={null} steps={steps} sale={sale} />
 */
export function ChargeOverlay(props: ChargeFlowInput) {
  const body = useRef<HTMLDivElement>(null)
  const flow = useChargeFlow(props)
  const step = chargeStep(flow)
  return (
    <ResponsiveOverlay
      fullscreen
      open={props.open && !flow.gone}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title={step.title}
      description={summary(flow)}
      initialFocus={body}
      footer={step.footer}
    >
      <StepBody key={step.name} focusRef={body}>
        {step.body}
      </StepBody>
    </ResponsiveOverlay>
  )
}

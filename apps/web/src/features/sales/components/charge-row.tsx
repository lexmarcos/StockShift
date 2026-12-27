import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { formatBrl } from "@/utils/money"

import type { RowCharge, RowChargeStatus } from "../utils/charge-state"
import { cardWords, type PaymentMethod } from "../utils/payment-methods"

/** What a sale's card rows can do with InfinitePay's app. */
export type ChargeContext = {
  /** Phones only: that is where InfinitePay's app is. */
  offered: boolean
  /** What the row to charge next lacks, once she tried to go on. */
  problem: { index: number; text: string } | null
  /** Goes on with a charge that doesn't pay (declined, given back, used). */
  onResolve: (index: number) => void
  /** Takes an approved charge off the sale: asks first. */
  onRelease: (index: number) => void
}

/**
 * On a card row InfinitePay could charge ("Cobrar R$ X", the screen's main
 * button): saying another card machine already did, or taking that back.
 * Only then can the sale be finished without charging it.
 *
 * @example <OtherMachineToggle pressed={false} problem={null} onChange={setOtherMachine} />
 */
export function OtherMachineToggle(props: {
  pressed: boolean
  problem: string | null
  disabled?: boolean
  onChange: (otherMachine: boolean) => void
}) {
  return (
    <div className="flex flex-col gap-3">
      {props.problem && (
        <div data-problem tabIndex={-1} className="outline-none">
          <FieldError>{props.problem}</FieldError>
        </div>
      )}
      <Button
        variant="outline"
        size="lg"
        aria-pressed={props.pressed}
        disabled={props.disabled}
        onClick={() => props.onChange(!props.pressed)}
      >
        Já cobrei em outra maquininha
      </Button>
    </div>
  )
}

const STATUS_WORDS: Record<RowChargeStatus, string> = {
  open: "InfinitePay: esperando sua resposta",
  approved: "InfinitePay: aprovado",
  declined: "InfinitePay: não aprovou",
  refunded: "InfinitePay: dinheiro já devolvido",
  used: "InfinitePay: já pagou outra venda",
}

/**
 * A row with a charge: what was charged can't be edited, only answered (at
 * the top of the screen), taken off (approved) or resolved (dead).
 *
 * @example <ChargedRow name="Pagamento 1" method="credit_card" charge={charge} onRelease={ask} onResolve={open} />
 */
export function ChargedRow(props: {
  name: string
  method: PaymentMethod
  charge: RowCharge
  disabled?: boolean
  onRelease: () => void
  onResolve: () => void
}) {
  const { charge } = props
  const amount = formatBrl(charge.amountCents)
  return (
    <fieldset className="flex flex-col gap-3 rounded-2xl border p-3">
      <legend className="sr-only">{props.name}</legend>
      <div className="flex flex-col gap-0.5">
        <p className="flex justify-between gap-4 text-base font-medium">
          <span>{cardWords(props.method, charge.installments)}</span>
          <span className="shrink-0 tabular-nums">{amount}</span>
        </p>
        <p className="text-base text-muted-foreground">
          {STATUS_WORDS[charge.status]}
        </p>
      </div>
      {!props.disabled && charge.status === "approved" && (
        <Button
          variant="ghost"
          className="self-start"
          aria-label={`Tirar cobrança de ${amount}`}
          onClick={props.onRelease}
        >
          Tirar da venda
        </Button>
      )}
      {!props.disabled &&
        charge.status !== "approved" &&
        charge.status !== "open" && (
          <Button variant="outline" size="lg" onClick={props.onResolve}>
            Resolver cobrança
          </Button>
        )}
    </fieldset>
  )
}

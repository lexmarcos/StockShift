import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import {
  firstDueRange,
  fiadoProblem,
  installmentPlan,
  MAX_INSTALLMENTS,
  planSummary,
} from "../utils/installment-plan"
import type { FiadoTerms } from "../utils/sale-money"

/** What the fiado row needs from the sale around it. */
export type FiadoContext = {
  /** The sale's day (`YYYY-MM-DD`, America/Fortaleza). */
  today: string
  hasCustomer: boolean
  /** Opens the sale's customer picker ("Escolher cliente"). */
  onChooseCustomer: () => void
}

const COUNT_OPTIONS = Array.from({ length: MAX_INSTALLMENTS }, (_, index) => {
  const count = index + 1
  return {
    value: String(count),
    label: count === 1 ? "1 parcela" : `${count} parcelas`,
  }
})

type Props = FiadoContext & {
  /** What this row puts on fiado. */
  amountCents: number
  terms: FiadoTerms
  disabled?: boolean
  onChange: (change: Partial<FiadoTerms>) => void
}

/**
 * A fiado payment's terms: how many monthly installments (1..12) and when
 * the first is due (the sale's day up to a year later), then the plan with
 * each date and amount, as the API will write it. Without a customer it
 * says so first, with "Escolher cliente".
 *
 * @example <FiadoTermsField {...fiado} amountCents={10_000} terms={row.installments} onChange={change} />
 */
export function FiadoTermsField(props: Props) {
  const id = useId()
  const range = firstDueRange(props.today)
  const problem = fiadoProblem({
    amountCents: props.amountCents,
    count: props.terms.count,
    firstDueOn: props.terms.firstDueOn,
    hasCustomer: true,
    today: props.today,
  })
  return (
    <div className="flex flex-col gap-3">
      {!props.hasCustomer && <NeedsCustomer {...props} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-count`}>Parcelas</Label>
          <ResponsiveSelect
            id={`${id}-count`}
            options={COUNT_OPTIONS}
            value={String(props.terms.count)}
            placeholder="Quantas parcelas"
            disabled={props.disabled}
            onValueChange={(value) => {
              if (value) props.onChange({ count: Number(value) })
            }}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-first`}>Primeira parcela vence em</Label>
          <Input
            id={`${id}-first`}
            type="date"
            min={range.earliest}
            max={range.latest}
            value={props.terms.firstDueOn}
            disabled={props.disabled}
            aria-invalid={problem?.field === "firstDueOn" || undefined}
            onChange={(event) =>
              props.onChange({ firstDueOn: event.target.value })
            }
          />
        </div>
      </div>
      <PlanOrProblem {...props} problem={problem?.message ?? null} />
    </div>
  )
}

function NeedsCustomer(props: Props) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border px-4 py-3">
      <p className="text-base font-medium">
        Fiado precisa de cliente: escolha quem vai pagar depois.
      </p>
      {!props.disabled && (
        <Button
          variant="outline"
          size="lg"
          className="self-start"
          onClick={props.onChooseCustomer}
        >
          Escolher cliente
        </Button>
      )}
    </div>
  )
}

function PlanOrProblem(props: Props & { problem: string | null }) {
  if (props.amountCents <= 0)
    return (
      <p className="text-base text-muted-foreground">
        Digite o valor do fiado para ver as parcelas.
      </p>
    )
  if (props.problem) return <FieldError>{props.problem}</FieldError>
  const plan = installmentPlan(
    props.amountCents,
    props.terms.count,
    props.terms.firstDueOn
  )
  return (
    <div className="flex flex-col gap-2">
      <p aria-live="polite" className="text-base font-medium tabular-nums">
        {planSummary(plan)}
      </p>
      {plan.length > 1 && (
        <ol
          aria-label="Parcelas do fiado"
          className="flex flex-col gap-1 text-base tabular-nums"
        >
          {plan.map((installment) => (
            <li key={installment.number} className="flex justify-between gap-4">
              <span>
                {installment.number}ª · {formatDay(installment.dueOn)}
              </span>
              <span>{formatBrl(installment.amountCents)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

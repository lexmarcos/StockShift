import { useId } from "react"

import { ProblemAlert } from "@/components/feedback/problem-alert"
import { MoneyInput } from "@/components/form/money-input"
import { RadioButtons } from "@/components/form/radio-buttons"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { formatAmount, formatBrl } from "@/utils/money"

import type { PaymentForm } from "../hooks/use-payment-form"
import { OFFERED_METHODS } from "../utils/payment-methods"
import { BusinessDayField } from "./business-day-field"
import { CardInstallmentsField } from "./card-installments-field"

/**
 * What "Receber pagamento" asks: the day, how much, how it was paid (every
 * method in sight and none chosen, like "Nova venda") and a note. `failure`
 * is what the last send left to say.
 *
 * @example <PaymentFields form={form} failure={null} />
 */
export function PaymentFields(props: {
  form: PaymentForm
  failure: string | null
}) {
  const ids = { amount: useId(), note: useId() }
  const { form } = props
  const { values, change, locked } = form
  const container = useFocusFirstProblem(form.stopped)
  return (
    <div ref={container} className="flex flex-col gap-6 pb-4">
      {props.failure && <ProblemAlert message={props.failure} />}
      <BusinessDayField
        label="Data do pagamento"
        day={values.receivedOn}
        today={form.today}
        pastWords={(when) =>
          `Este pagamento vai ser registrado ${when}, não hoje.`
        }
        disabled={locked}
        onChange={(receivedOn) => change({ receivedOn })}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.amount}>Valor recebido</Label>
        <MoneyInput
          id={ids.amount}
          value={values.amount}
          disabled={locked}
          aria-invalid={form.amountProblem !== null || undefined}
          onChange={(amount) => change({ amount })}
        />
        {form.amountProblem && <FieldError>{form.amountProblem}</FieldError>}
        {!locked && form.choices.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {form.choices.map((choice) => (
              <Button
                key={choice.label}
                variant="outline"
                size="lg"
                onClick={() => change({ amount: formatAmount(choice.cents) })}
              >
                {choice.label}: {formatBrl(choice.cents)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <RadioButtons
        label="Forma de pagamento"
        options={OFFERED_METHODS}
        value={values.method}
        problem={form.methodProblem}
        disabled={locked}
        onChange={(method) => change({ method })}
      />
      {values.method === "credit_card" && (
        <CardInstallmentsField
          value={values.cardInstallments}
          disabled={locked}
          onChange={(cardInstallments) => change({ cardInstallments })}
        />
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.note}>Observação (opcional)</Label>
        <Textarea
          id={ids.note}
          value={values.note}
          maxLength={500}
          disabled={locked}
          onChange={(event) => change({ note: event.target.value })}
        />
      </div>
    </div>
  )
}

import { useId, useState, type ReactNode } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { MoneyInput } from "@/components/form/money-input"
import {
  DoneButton,
  PendingButton,
} from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { CustomerAccount, ReceivedPayment } from "@/types/api"
import { companyToday, formatDay } from "@/utils/expiry"
import { formatAmount, formatBrl, parseBrlToCents } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { useReceivePayment } from "../api/receive-payment"
import {
  accountUntil,
  allocationWords,
  amountChoices,
} from "../utils/account-words"
import {
  businessDay,
  businessDayProblem,
  recordedLater,
} from "../utils/business-day"
import {
  overpaymentThenWords,
  overpaymentWords,
  owedCents,
} from "../utils/describe-fiado-error"
import { receiveErrorMessage } from "../utils/describe-sales-error"
import {
  cardWords,
  DEFAULT_METHOD,
  isOfferedMethod,
  OFFERED_METHODS,
  type OfferedMethod,
} from "../utils/payment-methods"
import { BusinessDayField } from "./business-day-field"
import { CardInstallmentsField } from "./card-installments-field"
import { PaymentReceiptActions } from "./receipt-payment-overlay"

/** A payment with no answer: it may have been recorded; the retry is safe. */
const UNCERTAIN_PAYMENT =
  "Não deu para confirmar se o pagamento foi registrado. Toque em “Tentar de novo”: se ele já foi registrado, não se repete."

type Props = OverlayTaskProps & { account: CustomerAccount; storeId: string }

/** One step of the overlay: what the shared `ResponsiveOverlay` shows. */
type Step = {
  title: string
  description: string
  footer: ReactNode
  body: ReactNode
}

/**
 * Why what she typed can't go, checked against the balance shown, or what
 * was owed by `day` when the payment was received earlier.
 */
function amountProblem(
  text: string,
  account: CustomerAccount,
  day: string
): string | null {
  const parsed = parseBrlToCents(text)
  if (!parsed.ok || parsed.cents <= 0) return "Informe quanto o cliente pagou."
  const then = accountUntil(account, day).balance_cents
  if (parsed.cents <= then) return null
  return then < account.balance_cents
    ? overpaymentThenWords(then, day)
    : overpaymentWords(then)
}

/**
 * "Receber pagamento": how much the customer paid (prefilled, see
 * `amountChoices`), how, and an optional note; the API settles their
 * installments oldest first. One idempotency key per task: kept after an
 * unknown outcome ("Tentar de novo" sends the same, with the fields
 * locked), renewed after a definite refusal. "Data: Hoje" can be another
 * day for a payment typed in later. Then the receipt, in the same
 * overlay: what the payment settled.
 *
 * @example <ReceivePaymentOverlay {...overlay} account={account} storeId={store.id} />
 */
export function ReceivePaymentOverlay(props: Props) {
  const [receipt, setReceipt] = useState<ReceivedPayment | null>(null)
  const form = usePaymentForm(props, setReceipt)
  const step = receipt ? receiptStep(props, receipt) : paymentStep(props, form)
  return (
    <ResponsiveOverlay
      {...props}
      title={step.title}
      description={step.description}
      footer={step.footer}
    >
      {step.body}
    </ResponsiveOverlay>
  )
}

/** The key, sent once per task and kept across an unknown outcome. */
function usePaymentTask(
  props: Props,
  onReceived: (receipt: ReceivedPayment) => void
) {
  const [key, setKey] = useState(randomUuid)
  const [uncertain, setUncertain] = useState(false)
  const receive = useReceivePayment({
    mutationConfig: { onSuccess: (receipt) => onReceived(receipt) },
  })
  const send = (input: {
    method: OfferedMethod
    cardInstallments: number
    cents: number
    note: string
    receivedOn: string | undefined
  }) =>
    receive.mutate(
      {
        customerId: props.account.customer.id,
        store_id: props.storeId,
        idempotency_key: key,
        method: input.method,
        amount_cents: input.cents,
        ...(input.method === "credit_card" && {
          card_installments: input.cardInstallments,
        }),
        note: input.note.trim() || null,
        ...(input.receivedOn !== undefined && {
          received_on: input.receivedOn,
        }),
      },
      {
        onError: (error) => {
          const unknown = outcomeUnknown(error)
          setUncertain(unknown)
          if (!unknown) setKey(randomUuid())
        },
      }
    )
  return { send, uncertain, receive }
}

function usePaymentForm(
  props: Props,
  onReceived: (receipt: ReceivedPayment) => void
) {
  // Read each time: the app may stay open past midnight.
  const today = companyToday()
  const [receivedOn, setReceivedOn] = useState<string>()
  const day = businessDay(receivedOn, today)
  const choices = amountChoices(accountUntil(props.account, day))
  const [amount, setAmount] = useState(() =>
    formatAmount(choices[0]?.cents ?? props.account.balance_cents)
  )
  const [method, setMethod] = useState<OfferedMethod>(DEFAULT_METHOD)
  const [cardInstallments, setCardInstallments] = useState(1)
  const [note, setNote] = useState("")
  const [tried, setTried] = useState(false)
  const task = usePaymentTask(props, onReceived)
  // A refusal is about the amount sent: typing another one clears it.
  const changeAmount = (value: string) => {
    setAmount(value)
    if (task.receive.error) task.receive.reset()
  }
  const submit = () => {
    setTried(true)
    const parsed = parseBrlToCents(amount)
    const problem =
      businessDayProblem(receivedOn, today) ??
      amountProblem(amount, props.account, day)
    if (!task.uncertain && (problem || !parsed.ok)) return
    const cents = parsed.ok ? parsed.cents : 0
    task.send({ method, cardInstallments, cents, note, receivedOn })
  }
  // A refusal may be about the day: picking another one clears it.
  const changeDay = (picked: string | undefined) => {
    setReceivedOn(picked)
    if (task.receive.error) task.receive.reset()
  }
  const fields = {
    amount,
    method,
    cardInstallments,
    note,
    choices,
    receivedOn,
    day,
    today,
  }
  const set = {
    amount: changeAmount,
    method: setMethod,
    cardInstallments: setCardInstallments,
    note: setNote,
    receivedOn: changeDay,
  }
  return { fields, set, task, tried, submit }
}

type PaymentForm = ReturnType<typeof usePaymentForm>

/**
 * Under the amount: nothing while locked (the payment may exist, so the
 * refetched balance would wrongly call the same amount too big); the API's
 * own balance after its refusal; else the check against the balance shown.
 */
function fieldProblem(props: Props, form: PaymentForm): string | null {
  if (form.task.uncertain || form.task.receive.isPending) return null
  const owed = owedCents(form.task.receive.error)
  if (owed !== null) return overpaymentWords(owed)
  if (!form.tried) return null
  return amountProblem(form.fields.amount, props.account, form.fields.day)
}

function failureMessage(form: PaymentForm): string | null {
  if (form.task.uncertain) return UNCERTAIN_PAYMENT
  const { error } = form.task.receive
  if (!error || owedCents(error) !== null) return null
  return receiveErrorMessage(error)
}

function paymentStep(props: Props, form: PaymentForm): Step {
  const { account } = props
  return {
    title: "Receber pagamento",
    description: `${account.customer.name} deve ${formatBrl(account.balance_cents)}. O pagamento quita as parcelas mais antigas primeiro.`,
    footer: (
      <>
        <PendingButton
          pending={form.task.receive.isPending}
          label={form.task.uncertain ? "Tentar de novo" : "Receber pagamento"}
          pendingLabel="Recebendo"
          onClick={form.submit}
        />
        <Button
          variant="outline"
          size="lg"
          onClick={() => props.onOpenChange(false)}
        >
          Cancelar
        </Button>
      </>
    ),
    body: (
      <PaymentFields
        form={form}
        problem={fieldProblem(props, form)}
        failure={failureMessage(form)}
      />
    ),
  }
}

function PaymentFields(props: {
  form: PaymentForm
  problem: string | null
  failure: string | null
}) {
  const ids = { amount: useId(), method: useId(), note: useId() }
  const { fields, set, task } = props.form
  const locked = task.uncertain
  return (
    <div className="flex flex-col gap-6 pb-4">
      {props.failure && <ErrorAlert message={props.failure} />}
      <BusinessDayField
        label="Data do pagamento"
        day={fields.receivedOn}
        today={fields.today}
        pastWords={(when) =>
          `Este pagamento vai ser registrado ${when}, não hoje.`
        }
        disabled={locked}
        onChange={set.receivedOn}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.amount}>Valor recebido</Label>
        <MoneyInput
          id={ids.amount}
          value={fields.amount}
          disabled={locked}
          aria-invalid={props.problem !== null || undefined}
          onChange={set.amount}
        />
        {props.problem && <FieldError>{props.problem}</FieldError>}
        {!locked && fields.choices.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {fields.choices.map((choice) => (
              <Button
                key={choice.label}
                variant="outline"
                size="lg"
                onClick={() => set.amount(formatAmount(choice.cents))}
              >
                {choice.label}: {formatBrl(choice.cents)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.method}>Forma de pagamento</Label>
        <ResponsiveSelect
          id={ids.method}
          options={OFFERED_METHODS}
          value={fields.method}
          placeholder="Escolha a forma"
          disabled={locked}
          onValueChange={(value) => {
            if (value && isOfferedMethod(value)) set.method(value)
          }}
        />
      </div>
      {fields.method === "credit_card" && (
        <CardInstallmentsField
          value={fields.cardInstallments}
          disabled={locked}
          onChange={set.cardInstallments}
        />
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={ids.note}>Observação (opcional)</Label>
        <Textarea
          id={ids.note}
          value={fields.note}
          maxLength={500}
          disabled={locked}
          onChange={(event) => set.note(event.target.value)}
        />
      </div>
    </div>
  )
}

function receiptStep(props: Props, receipt: ReceivedPayment): Step {
  const later = recordedLater(receipt.received_on, receipt.received_at)
  const day = later ? `, em ${formatDay(receipt.received_on)}` : ""
  return {
    title: "Pagamento recebido",
    description: `${formatBrl(receipt.amount_cents)} em ${cardWords(receipt.method, receipt.card_installments)}, de ${props.account.customer.name}${day}.`,
    footer: <DoneButton onDone={() => props.onOpenChange(false)} />,
    body: (
      <div className="flex flex-col gap-6 pb-4">
        <div className="flex flex-col gap-2">
          <h3 className="text-base font-medium">Quitou</h3>
          <ul aria-label="Quitou" className="flex flex-col gap-1">
            {receipt.allocations.map((allocation) => (
              <li
                key={`${allocation.sale_id}:${allocation.number}`}
                className="text-base tabular-nums"
              >
                {allocationWords(allocation, props.account)}
              </li>
            ))}
          </ul>
        </div>
        {/* In place: an overlay never opens another one. */}
        <section aria-label="Recibo" className="flex flex-col gap-2">
          <h3 className="text-base font-medium">Recibo</h3>
          <PaymentReceiptActions payment={receipt} account={props.account} />
        </section>
      </div>
    ),
  }
}

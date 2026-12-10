import { useId, useState } from "react"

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
import { formatAmount, formatBrl, parseBrlToCents } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { useReceivePayment } from "../api/receive-payment"
import { allocationWords, amountChoices } from "../utils/account-words"
import { overpaymentWords, owedCents } from "../utils/describe-fiado-error"
import { receiveErrorMessage } from "../utils/describe-sales-error"
import {
  DEFAULT_METHOD,
  isOfferedMethod,
  OFFERED_METHODS,
  paymentMethodLabel,
  type OfferedMethod,
} from "../utils/payment-methods"

/** A payment with no answer: it may have been recorded; the retry is safe. */
const UNCERTAIN_PAYMENT =
  "Não deu para confirmar se o pagamento foi registrado. Toque em “Tentar de novo”: se ele já foi registrado, não se repete."

type Props = OverlayTaskProps & { account: CustomerAccount; storeId: string }

/** What she typed, or why it can't go (checked against the balance shown). */
function amountProblem(text: string, balance: number): string | null {
  const parsed = parseBrlToCents(text)
  if (!parsed.ok || parsed.cents <= 0) return "Informe quanto o cliente pagou."
  return parsed.cents > balance ? overpaymentWords(balance) : null
}

/**
 * "Receber pagamento": how much the customer paid (prefilled, see
 * `amountChoices`), how, and an optional note; the API settles their
 * installments oldest first. One idempotency key per task: kept after an
 * unknown outcome ("Tentar de novo" sends the same, with the fields
 * locked), renewed after a definite refusal. Then the receipt: what the
 * payment settled.
 *
 * @example <ReceivePaymentOverlay {...overlay} account={account} storeId={store.id} />
 */
export function ReceivePaymentOverlay(props: Props) {
  const [receipt, setReceipt] = useState<ReceivedPayment | null>(null)
  if (receipt) return <ReceiptStep {...props} receipt={receipt} />
  return <PaymentStep {...props} onReceived={setReceipt} />
}

function usePaymentTask(
  props: Props,
  onReceived: (r: ReceivedPayment) => void
) {
  const [key, setKey] = useState(randomUuid)
  const [uncertain, setUncertain] = useState(false)
  const receive = useReceivePayment({
    mutationConfig: { onSuccess: (receipt) => onReceived(receipt) },
  })
  const send = (input: {
    method: OfferedMethod
    cents: number
    note: string
  }) =>
    receive.mutate(
      {
        customerId: props.account.customer.id,
        store_id: props.storeId,
        idempotency_key: key,
        method: input.method,
        amount_cents: input.cents,
        note: input.note.trim() || null,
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

function PaymentStep(
  props: Props & { onReceived: (receipt: ReceivedPayment) => void }
) {
  const { account } = props
  const ids = { amount: useId(), method: useId(), note: useId() }
  const choices = amountChoices(account)
  const [amount, setAmount] = useState(() =>
    formatAmount(choices[0]?.cents ?? account.balance_cents)
  )
  const [method, setMethod] = useState<OfferedMethod>(DEFAULT_METHOD)
  const [note, setNote] = useState("")
  const [tried, setTried] = useState(false)
  const task = usePaymentTask(props, props.onReceived)
  const locked = task.uncertain
  const problem = amountProblem(amount, account.balance_cents)
  const owed = owedCents(task.receive.error)
  const submit = () => {
    setTried(true)
    const parsed = parseBrlToCents(amount)
    if (!locked && (problem || !parsed.ok)) return
    task.send({ method, cents: parsed.ok ? parsed.cents : 0, note })
  }
  const failure = locked
    ? UNCERTAIN_PAYMENT
    : owed === null && task.receive.error
      ? receiveErrorMessage(task.receive.error)
      : null
  const fieldProblem =
    owed !== null && !task.receive.isPending
      ? overpaymentWords(owed)
      : tried
        ? problem
        : null
  return (
    <ResponsiveOverlay
      {...props}
      title="Receber pagamento"
      description={`${account.customer.name} deve ${formatBrl(account.balance_cents)}. O pagamento quita as parcelas mais antigas primeiro.`}
      footer={
        <>
          <PendingButton
            pending={task.receive.isPending}
            label={locked ? "Tentar de novo" : "Receber pagamento"}
            pendingLabel="Recebendo"
            onClick={submit}
          />
          <Button
            variant="outline"
            size="lg"
            onClick={() => props.onOpenChange(false)}
          >
            Cancelar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6 pb-4">
        {failure && <ErrorAlert message={failure} />}
        <div className="flex flex-col gap-2">
          <Label htmlFor={ids.amount}>Valor recebido</Label>
          <MoneyInput
            id={ids.amount}
            value={amount}
            disabled={locked}
            aria-invalid={fieldProblem !== null || undefined}
            onChange={setAmount}
          />
          {fieldProblem && <FieldError>{fieldProblem}</FieldError>}
          {!locked && choices.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {choices.map((choice) => (
                <Button
                  key={choice.label}
                  variant="outline"
                  size="lg"
                  onClick={() => setAmount(formatAmount(choice.cents))}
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
            value={method}
            placeholder="Escolha a forma"
            disabled={locked}
            onValueChange={(value) => {
              if (value && isOfferedMethod(value)) setMethod(value)
            }}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={ids.note}>Observação (opcional)</Label>
          <Textarea
            id={ids.note}
            value={note}
            maxLength={500}
            disabled={locked}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>
    </ResponsiveOverlay>
  )
}

function ReceiptStep(props: Props & { receipt: ReceivedPayment }) {
  const { receipt, account } = props
  return (
    <ResponsiveOverlay
      {...props}
      title="Pagamento recebido"
      description={`${formatBrl(receipt.amount_cents)} em ${paymentMethodLabel(receipt.method)}, de ${account.customer.name}.`}
      footer={<DoneButton onDone={() => props.onOpenChange(false)} />}
    >
      <div className="flex flex-col gap-2 pb-4">
        <h3 className="text-base font-medium">Quitou</h3>
        <ul aria-label="Quitou" className="flex flex-col gap-1">
          {receipt.allocations.map((allocation) => (
            <li
              key={`${allocation.sale_id}:${allocation.number}`}
              className="text-base tabular-nums"
            >
              {allocationWords(allocation, account)}
            </li>
          ))}
        </ul>
      </div>
    </ResponsiveOverlay>
  )
}

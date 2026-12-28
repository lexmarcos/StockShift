import { useState } from "react"

import type { CustomerAccount, ReceivedPayment } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { formatAmount, parseBrlToCents } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { accountUntil, amountChoices } from "../utils/account-words"
import { businessDay, businessDayProblem } from "../utils/business-day"
import {
  overpaymentThenWords,
  overpaymentWords,
  owedCents,
} from "../utils/describe-fiado-error"
import { isOfferedMethod, type OfferedMethod } from "../utils/payment-methods"
import type { PaymentRequest, WaitingPayment } from "../utils/waiting-payment"
import { useSendPayment } from "./use-send-payment"
import { useWaitingPayment } from "./use-waiting-payment"

/** What she fills in; `receivedOn` undefined = today, `method` null = not chosen. */
type PaymentValues = {
  amount: string
  method: OfferedMethod | null
  cardInstallments: number
  note: string
  receivedOn: string | undefined
}

/** The payment waiting for an answer, as its fields show it. */
function valuesOf(waiting: WaitingPayment, today: string): PaymentValues {
  return {
    amount: formatAmount(waiting.amount_cents),
    method: isOfferedMethod(waiting.method) ? waiting.method : null,
    cardInstallments: waiting.card_installments ?? 1,
    note: waiting.note ?? "",
    receivedOn: waiting.received_on === today ? undefined : waiting.received_on,
  }
}

/** A new payment starts on what `amountChoices` suggests, with no method. */
function newValues(account: CustomerAccount, today: string): PaymentValues {
  const [first] = amountChoices(accountUntil(account, today))
  return {
    amount: formatAmount(first?.cents ?? account.balance_cents),
    method: null,
    cardInstallments: 1,
    note: "",
    receivedOn: undefined,
  }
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

/** The request of what she filled in, with a key of its own; null while something is missing. */
function paymentRequest(
  values: PaymentValues,
  payment: { account: CustomerAccount; storeId: string; today: string }
): PaymentRequest | null {
  const { account, storeId, today } = payment
  const { method, receivedOn } = values
  const amount = parseBrlToCents(values.amount)
  const problem =
    businessDayProblem(receivedOn, today) ??
    amountProblem(values.amount, account, businessDay(receivedOn, today))
  if (problem !== null || !amount.ok || method === null) return null
  return {
    customerId: account.customer.id,
    store_id: storeId,
    idempotency_key: randomUuid(),
    method,
    amount_cents: amount.cents,
    ...(method === "credit_card" && {
      card_installments: values.cardInstallments,
    }),
    note: values.note.trim() || null,
    ...(receivedOn !== undefined && { received_on: receivedOn }),
  }
}

/**
 * "Receber pagamento" as she fills it in. With a payment of this customer
 * still waiting for its answer, the fields are that one's, locked, and
 * `submit` sends it again; a new one can't start before. A refusal unlocks
 * them; changing what it was about clears it. `onSettledElsewhere`: another
 * screen heard the answer.
 *
 * @example const form = usePaymentForm({ account, storeId, open, onReceived: setReceipt, onSettledElsewhere: close })
 */
export function usePaymentForm(options: {
  account: CustomerAccount
  storeId: string
  open: boolean
  onReceived: (receipt: ReceivedPayment) => void
  onSettledElsewhere: () => void
}) {
  const { account } = options
  // Read each time: the app may stay open past midnight.
  const today = companyToday()
  const kept = useWaitingPayment(
    account.customer.id,
    options.onSettledElsewhere
  )
  const { waiting } = kept
  const [typed, setTyped] = useState(() =>
    waiting ? valuesOf(waiting, today) : newValues(account, today)
  )
  // What waits is what is shown, also when another tab sent it.
  const values = waiting ? valuesOf(waiting, today) : typed
  const [attempt, setAttempt] = useState(0)
  const [failures, setFailures] = useState(0)
  const { send, onItsWay, error, reset } = useSendPayment({
    ...kept,
    customer: account.customer,
    open: options.open,
    onReceived: options.onReceived,
  })
  const day = businessDay(values.receivedOn, today)
  const tried = attempt > 0
  const locked = waiting !== null || onItsWay
  const change = (edit: Partial<PaymentValues>) => {
    setTyped((now) => ({ ...now, ...edit }))
    if (error) reset()
  }
  const submit = () => {
    setAttempt((count) => count + 1)
    send(paymentRequest(values, { ...options, today }), () =>
      setFailures((count) => count + 1)
    )
  }
  /**
   * Under the amount: nothing while locked (the payment may exist, so the
   * refetched balance would wrongly call the same amount too big); the
   * API's own balance after its refusal; else the check against the balance
   * shown.
   */
  const amountSaid = (): string | null => {
    if (locked) return null
    const owed = owedCents(error)
    if (owed !== null) return overpaymentWords(owed)
    return tried ? amountProblem(values.amount, account, day) : null
  }
  return {
    values,
    change,
    submit,
    today,
    choices: amountChoices(accountUntil(account, day)),
    locked,
    pending: onItsWay,
    /** Sent, and nothing said yet whether it was recorded. */
    uncertain: waiting !== null && !onItsWay,
    error,
    amountProblem: amountSaid(),
    methodProblem:
      tried && values.method === null ? "Escolha como o cliente pagou." : null,
    /** Goes up when something stops the payment: `useFocusFirstProblem`. */
    stopped: attempt + failures,
  }
}

export type PaymentForm = ReturnType<typeof usePaymentForm>

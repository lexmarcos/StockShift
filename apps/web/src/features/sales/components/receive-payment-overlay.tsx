import { useState, type ReactNode } from "react"

import {
  DoneButton,
  PendingButton,
} from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import type { CustomerAccount, ReceivedPayment } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { usePaymentForm, type PaymentForm } from "../hooks/use-payment-form"
import { settledLines } from "../utils/account-words"
import { recordedLater } from "../utils/business-day"
import { owedCents } from "../utils/describe-fiado-error"
import { receiveErrorMessage } from "../utils/describe-sales-error"
import { settlingWords } from "../utils/old-debt-words"
import { cardWords } from "../utils/payment-methods"
import { PaymentFields } from "./payment-fields"
import { PaymentReceiptActions } from "./receipt-payment-overlay"

/** A payment with no answer: it may have been recorded; the retry is safe. */
const UNCERTAIN_PAYMENT =
  "Não deu para confirmar se o pagamento foi registrado. Toque em “Tentar de novo”: se ele já foi registrado, não se repete. Depois disso você pode receber outro."

type Props = OverlayTaskProps & { account: CustomerAccount; storeId: string }

/** One step of the overlay: what the shared `ResponsiveOverlay` shows. */
type Step = {
  title: string
  description: string
  footer: ReactNode
  body: ReactNode
}

/**
 * "Receber pagamento": how much the customer paid (prefilled, see
 * `amountChoices`), how, and an optional note; the API settles their old
 * debts first, then installments, oldest first. The payment is kept on the
 * device before it is sent and until its answer: one that waits for it is
 * what opens here, locked, to send again (`usePaymentForm`). "Data: Hoje"
 * can be another day for a payment typed in later. Then the receipt, in the
 * same overlay: what the payment settled.
 *
 * @example <ReceivePaymentOverlay {...overlay} account={account} storeId={store.id} />
 */
export function ReceivePaymentOverlay(props: Props) {
  const [receipt, setReceipt] = useState<ReceivedPayment | null>(null)
  const form = usePaymentForm({
    account: props.account,
    storeId: props.storeId,
    open: props.open,
    onReceived: setReceipt,
    onSettledElsewhere: () => props.onOpenChange(false),
  })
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

function failureMessage(form: PaymentForm): string | null {
  if (form.pending) return null
  if (form.uncertain) return UNCERTAIN_PAYMENT
  if (!form.error || owedCents(form.error) !== null) return null
  return receiveErrorMessage(form.error)
}

function paymentStep(props: Props, form: PaymentForm): Step {
  const { account } = props
  return {
    title: "Receber pagamento",
    description: `${account.customer.name} deve ${formatBrl(account.balance_cents)}. ${settlingWords(account)}`,
    footer: (
      <>
        <PendingButton
          pending={form.pending}
          label={form.uncertain ? "Tentar de novo" : "Receber pagamento"}
          pendingLabel="Recebendo"
          onClick={form.submit}
        />
        <Button
          variant="outline"
          size="lg"
          onClick={() => props.onOpenChange(false)}
        >
          {form.locked ? "Fechar" : "Cancelar"}
        </Button>
      </>
    ),
    body: <PaymentFields form={form} failure={failureMessage(form)} />,
  }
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
            {settledLines(receipt, props.account).map((line) => (
              <li key={line.key} className="text-base tabular-nums">
                {line.words}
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

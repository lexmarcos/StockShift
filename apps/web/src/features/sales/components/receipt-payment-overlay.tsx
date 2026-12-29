import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import type { CustomerAccount, ReceivedPayment } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { useReceiptLogo } from "../hooks/use-receipt-logo"
import { paymentReceipt } from "../utils/receipt-payment"
import { ReceiptActions } from "./receipt-actions"

/**
 * A fiado payment's receipt actions (PDF, WhatsApp, text), for the receipt
 * step of "Receber pagamento" and the overlay of an older payment.
 *
 * @example <PaymentReceiptActions payment={payment} account={account} />
 */
export function PaymentReceiptActions(props: {
  payment: ReceivedPayment
  account: CustomerAccount
}) {
  const user = useUser()
  const { stores } = useCurrentStore()
  const loadLogo = useReceiptLogo()
  const receipt = paymentReceipt(props.payment, props.account, {
    company: user.company_name,
    today: companyToday(),
    stores: stores.map((store) => store.name),
  })
  return (
    <ReceiptActions
      receipt={receipt}
      phone={props.account.customer.phone ?? null}
      loadLogo={loadLogo}
    />
  )
}

/**
 * "Recibo" of a payment in the customer's account: the same actions in an
 * overlay of their own.
 *
 * @example <PaymentReceiptOverlay {...overlay} payment={payment} account={account} />
 */
export function PaymentReceiptOverlay(
  props: OverlayTaskProps & {
    payment: ReceivedPayment
    account: CustomerAccount
  }
) {
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title="Recibo do pagamento"
      description={`${formatBrl(props.payment.amount_cents)} de ${props.account.customer.name}.`}
      footer={
        <Button
          variant="outline"
          size="lg"
          onClick={() => props.onOpenChange(false)}
        >
          Fechar
        </Button>
      }
    >
      <div className="pb-4">
        <PaymentReceiptActions
          payment={props.payment}
          account={props.account}
        />
      </div>
    </ResponsiveOverlay>
  )
}

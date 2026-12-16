import { WhatsappIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { Button } from "@/components/ui/button"
import type { PaymentLink } from "@/types/api"

import { useCustomer } from "../api/get-customer"
import { paymentLinkText } from "../utils/payment-link-message"
import { formatPhone } from "../utils/phone"
import { whatsappLink } from "../utils/receipt-whatsapp"

type Props = { link: PaymentLink; address: string }

/**
 * "Enviar no WhatsApp": opens the customer's chat (or asks whom to send it
 * to) with the link's message, like the receipts do.
 *
 * @example {link.url && <PaymentLinkWhatsapp link={link} address={link.url} />}
 */
export function PaymentLinkWhatsapp(props: Props) {
  const { customer } = props.link
  return customer ? (
    <ToCustomer {...props} customerId={customer.id} />
  ) : (
    <SendButton {...props} phone={null} />
  )
}

/** The link names its customer without the phone: WhatsApp needs it. */
function ToCustomer(props: Props & { customerId: string }) {
  const customer = useCustomer(props.customerId)
  return (
    <SendButton
      {...props}
      phone={customer.data?.phone ?? null}
      phonePending={customer.isPending}
    />
  )
}

function SendButton(
  props: Props & { phone: string | null; phonePending?: boolean }
) {
  const { opener } = useDeliveryServices()
  const text = paymentLinkText(props.link, props.address)
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="lg"
        disabled={props.phonePending}
        onClick={() => opener.open(whatsappLink(text, props.phone))}
      >
        <HugeiconsIcon icon={WhatsappIcon} data-icon="inline-start" />
        Enviar no WhatsApp
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {props.phone
          ? `Abre a conversa com ${formatPhone(props.phone)}.`
          : "Você escolhe o contato no WhatsApp."}
      </p>
    </div>
  )
}

import { WhatsappIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { Button } from "@/components/ui/button"

import { whatsappLink } from "../utils/receipt-whatsapp"

/**
 * Opens the customer's WhatsApp chat, like the receipts do, with nothing
 * written: what to say about a debt is hers.
 *
 * @example {customer.phone && <CustomerChatButton name={customer.name} phone={customer.phone} />}
 */
export function CustomerChatButton(props: { name: string; phone: string }) {
  const { opener } = useDeliveryServices()
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label={`Conversar com ${props.name} no WhatsApp`}
      onClick={() => opener.open(whatsappLink("", props.phone))}
    >
      <HugeiconsIcon icon={WhatsappIcon} className="size-5" aria-hidden />
    </Button>
  )
}

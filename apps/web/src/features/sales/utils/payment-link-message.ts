import type { PaymentLink } from "@/types/api"
import { formatShortMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

/**
 * The WhatsApp message with a link: what it is, how much, the address and
 * until when. Plain spaces only (a no-break one costs more in a URL).
 *
 * @example paymentLinkText(link, "https://checkout.infinitepay.com.br/…")
 */
export function paymentLinkText(
  link: Pick<PaymentLink, "description" | "total_cents" | "expires_at">,
  address: string
): string {
  return [
    `Oi! Aqui está o link para pagar sua compra: ${link.description}.`,
    `Total: ${formatBrl(link.total_cents)}, por Pix ou cartão em até 12x.`,
    address,
    `O link vale até ${formatShortMoment(link.expires_at)}.`,
  ]
    .map((line) => line.replaceAll(/\s+/gu, " "))
    .join("\n")
}

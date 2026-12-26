// WhatsApp's click-to-chat links (receipts, payment links, a debtor's chat,
// the list of what to buy again).

/**
 * Longest link we open. Long URLs are where links break (old Android
 * intents, some in-app browsers, link shorteners): 2,000 characters is the
 * long-standing safe length, so who writes a long message shortens it.
 */
export const WHATSAPP_URL_MAX = 2000

/** Stored phones are Brazilian digits without +55 (`features/sales/utils/phone.ts`). */
const NATIONAL_PHONE = /^\d{10,11}$/

/**
 * The click-to-chat link: straight to the customer's chat when we have a
 * phone, else WhatsApp asks whom to send it to. With no text, the chat
 * opens with nothing written.
 *
 * @example whatsappLink("Oi", "84998765432") // "https://wa.me/5584998765432?text=Oi"
 */
export function whatsappLink(text: string, phone: string | null): string {
  const chat = phone !== null && NATIONAL_PHONE.test(phone) ? `55${phone}` : ""
  const message = text === "" ? "" : `?text=${encodeURIComponent(text)}`
  return `https://wa.me/${chat}${message}`
}

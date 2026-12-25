import type { ReceiptDocument } from "./receipt-model"
import { receiptText, WHOLE_TEXT, type TextShortening } from "./receipt-text"

// "Enviar pelo WhatsApp": WhatsApp's click-to-chat link with the receipt
// as the message. Long URLs are where links break (old Android intents,
// some in-app browsers, link shorteners): 2,000 characters is the long-
// standing safe length, so a long sale's message is shortened step by step
// until it fits — product names, then fewer item lines, then the heading's
// names and a payment's list of what it settled (10 lines, then "e mais N
// parcelas"), then the rows' small lines. Totals, payments, a sale's
// installments, the amount received and what is owed always stay; if even
// the shortest version is longer (never seen with the API's limits), it
// goes anyway. "Copiar texto" still has the whole message.

/** Longest link we open. */
export const WHATSAPP_URL_MAX = 2000

const SHORTEST_HEADING = { itemName: 24, itemsShown: 0, heading: 40 }

const SHORTER: readonly TextShortening[] = [
  WHOLE_TEXT,
  { ...WHOLE_TEXT, itemName: 32 },
  { ...WHOLE_TEXT, itemName: 24, itemsShown: 8 },
  { ...WHOLE_TEXT, itemName: 24, itemsShown: 0 },
  { ...SHORTEST_HEADING, notes: true, rowsShown: 10 },
  { ...SHORTEST_HEADING, notes: false, rowsShown: 10 },
]

/** Stored phones are Brazilian digits without +55 (`utils/phone.ts`). */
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

/**
 * The receipt's WhatsApp link, its message as whole as fits in
 * `WHATSAPP_URL_MAX` (the shortest version when none does).
 *
 * @example receiptWhatsappLink(saleReceipt(sale, company), customer.phone)
 */
export function receiptWhatsappLink(
  receipt: ReceiptDocument,
  phone: string | null
): string {
  let link = ""
  for (const shortening of SHORTER) {
    link = whatsappLink(receiptText(receipt, shortening), phone)
    if (link.length <= WHATSAPP_URL_MAX) return link
  }
  return link
}

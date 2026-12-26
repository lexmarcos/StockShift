import { WHATSAPP_URL_MAX, whatsappLink } from "@/utils/whatsapp-link"

import type { ReceiptDocument } from "./receipt-model"
import { receiptText, WHOLE_TEXT, type TextShortening } from "./receipt-text"

// "Enviar pelo WhatsApp": WhatsApp's click-to-chat link with the receipt
// as the message. A long sale's message is shortened step by step until it
// fits in `WHATSAPP_URL_MAX`: product names, then fewer item lines, then the
// heading's names and a payment's list of what it settled (10 lines, then
// "e mais N parcelas"), then the rows' small lines. Totals, payments, a
// sale's installments, the amount received and what is owed always stay; if
// even the shortest version is longer (never seen with the API's limits), it
// goes anyway. "Copiar texto" still has the whole message.

const SHORTEST_HEADING = { itemName: 24, itemsShown: 0, heading: 40 }

const SHORTER: readonly TextShortening[] = [
  WHOLE_TEXT,
  { ...WHOLE_TEXT, itemName: 32 },
  { ...WHOLE_TEXT, itemName: 24, itemsShown: 8 },
  { ...WHOLE_TEXT, itemName: 24, itemsShown: 0 },
  { ...SHORTEST_HEADING, notes: true, rowsShown: 10 },
  { ...SHORTEST_HEADING, notes: false, rowsShown: 10 },
]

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

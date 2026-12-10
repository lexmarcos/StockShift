import { formatBrl } from "@/utils/money"

import type {
  ReceiptDocument,
  ReceiptItem,
  ReceiptRow,
  ReceiptSection,
} from "./receipt-model"

// A receipt as a WhatsApp message: plain text, `*bold*` for the company,
// headings, totals and what is still owed. "Copiar texto" copies it whole;
// the WhatsApp link may need a shorter one (`receipt-whatsapp.ts`), which
// these options make without ever touching a total, a payment, a sale's
// installment or what is owed (a payment's list of what it settled may be
// cut: the amount received is said above it).

export type TextShortening = {
  /** Longest product name, in characters (null: whole). */
  itemName: number | null
  /** How many item lines before "e mais N itens" (null: all; 0: one summary line). */
  itemsShown: number | null
  /** Longest company, store and customer name (null: whole). */
  heading: number | null
  /** Whether rows keep their small line (due dates, states). */
  notes: boolean
  /** How many rows of a section with `more` before "e mais N parcelas" (null: all). */
  rowsShown: number | null
}

export const WHOLE_TEXT: TextShortening = {
  itemName: null,
  itemsShown: null,
  heading: null,
  notes: true,
  rowsShown: null,
}

/**
 * Whitespace (line breaks, the no-break space Intl puts after "R$") as one
 * plain space: a name can't break the message's lines, and a plain space
 * costs 3 characters in a URL where a no-break one costs 6.
 */
function oneLine(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim()
}

/**
 * `text` cut to `max` characters with "…", counting code points so an
 * emoji is never split (a lone surrogate would break `encodeURIComponent`).
 *
 * @example clip("Kaiak Aventura Masculino", 10) // "Kaiak Ave…"
 */
export function clip(text: string, max: number | null): string {
  const characters = Array.from(oneLine(text))
  if (max === null || characters.length <= max) return characters.join("")
  return `${characters
    .slice(0, Math.max(0, max - 1))
    .join("")
    .trimEnd()}…`
}

function bold(text: string): string {
  return `*${text}*`
}

/**
 * The receipt as a WhatsApp message, whole or shortened.
 *
 * @example receiptText(saleReceipt(sale, "Ana Cosméticos"))
 */
export function receiptText(
  receipt: ReceiptDocument,
  shortening: TextShortening = WHOLE_TEXT
): string {
  const blocks = [
    headingLines(receipt, shortening.heading),
    ...receipt.sections.map((section) => sectionLines(section, shortening)),
  ]
  return blocks.map((lines) => lines.join("\n")).join("\n\n")
}

function headingLines(receipt: ReceiptDocument, max: number | null): string[] {
  const customer = receipt.customer
    ? [`Cliente: ${clip(receipt.customer, max)}`]
    : []
  return [
    bold(clip(receipt.company, max)),
    clip(receipt.store, max),
    oneLine(receipt.title),
    oneLine(receipt.moment),
    ...customer,
  ]
}

function sectionLines(
  section: ReceiptSection,
  shortening: TextShortening
): string[] {
  if (section.kind === "items") return itemLines(section.items, shortening)
  const heading = section.heading ? [bold(oneLine(section.heading))] : []
  const cut =
    section.more && shortening.rowsShown !== null
      ? shortening.rowsShown
      : section.rows.length
  const rows = section.rows.slice(0, cut)
  const rest = section.rows.length - rows.length
  const more =
    section.more && rest > 0
      ? [
          `e mais ${rest} ${rest === 1 ? section.more.singular : section.more.plural}`,
        ]
      : []
  return [...heading, ...rows.map((row) => rowLine(row, shortening)), ...more]
}

function rowLine(row: ReceiptRow, shortening: TextShortening): string {
  const amount = row.amount === "" ? "" : `: ${oneLine(row.amount)}`
  const line = `${oneLine(row.label)}${amount}`
  const note = shortening.notes && row.note ? ` (${oneLine(row.note)})` : ""
  return row.strong ? `${bold(line)}${note}` : `${line}${note}`
}

/** "2x Kaiak · 100 ml: R$ 279,80", then "e mais 3 itens: R$ X" when cut. */
function itemLines(
  items: readonly ReceiptItem[],
  shortening: TextShortening
): string[] {
  const shown = items.slice(0, shortening.itemsShown ?? items.length)
  const rest = items.slice(shown.length)
  const lines = shown.map((item) => itemLine(item, shortening.itemName))
  if (rest.length === 0) return lines
  const units = rest.reduce((sum, item) => sum + item.quantity, 0)
  const cents = rest.reduce((sum, item) => sum + item.totalCents, 0)
  const what = units === 1 ? "1 item" : `${units} itens`
  const label = shown.length === 0 ? what : `e mais ${what}`
  return [...lines, `${label}: ${oneLine(formatBrl(cents))}`]
}

function itemLine(item: ReceiptItem, max: number | null): string {
  const count = item.quantity > 1 ? `${item.quantity}x ` : ""
  return `${count}${clip(item.name, max)}: ${oneLine(formatBrl(item.totalCents))}`
}

import type { SaleLine } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"

// A receipt as plain data: what the customer may see of a sale or of a
// fiado payment, already in pt-BR words. Two renderers draw it — the
// WhatsApp text (`receipt-text.ts`) and the PDF pages (`receipt-pages.ts`)
// — so both say the same facts. It has no field for costs, profit, unit
// codes, notes or the seller: whoever prints it, those can't leak.

/** Units of one variant sold at one price, grouped as one line. */
export type ReceiptItem = {
  name: string
  quantity: number
  unitCents: number
  totalCents: number
}

/** A labelled amount ("Total R$ 90,00"), with an optional smaller line under it. */
export type ReceiptRow = {
  label: string
  /** Already in words or money ("R$ 30,00", "Pix"); "" when the label says it all. */
  amount: string
  note: string | null
  /** Totals and what is still owed: bold, never shortened. */
  strong: boolean
}

export type ReceiptSection =
  | { kind: "items"; items: ReceiptItem[] }
  | {
      kind: "rows"
      heading: string | null
      rows: ReceiptRow[]
      /**
       * Rows a shortened WhatsApp message may cut to "e mais N parcelas"
       * (what a payment settled: its amount is said above); absent = never.
       */
      more?: { singular: string; plural: string }
    }

export type ReceiptDocument = {
  /** PDF name without ".pdf". */
  fileName: string
  company: string
  store: string
  /** "Recibo de venda nº 3F9A2C". */
  title: string
  /** When it happened, in the company's time zone. */
  moment: string
  customer: string | null
  sections: ReceiptSection[]
}

/**
 * A short reference for a sale or payment, for people: the last 6 letters
 * and digits of its id, in capitals. Ids are UUIDv7, whose start is the
 * creation time (sales minutes apart share it) and whose end is random, so
 * the end tells them apart. Nothing is stored: it is the id, shortened.
 *
 * @example saleReference("01939f6e-2c4b-7d1a-9e3f-5b8c7a3f9a2c") // "3F9A2C"
 */
export function saleReference(id: string): string {
  return id
    .replaceAll(/[^0-9a-z]/gi, "")
    .slice(-6)
    .toUpperCase()
}

/** @example receiptRow("Total", "R$ 90,00", { strong: true }) */
export function receiptRow(
  label: string,
  amount: string,
  options: { note?: string | null; strong?: boolean } = {}
): ReceiptRow {
  return {
    label,
    amount,
    note: options.note ?? null,
    strong: options.strong ?? false,
  }
}

/**
 * "Loja Natal" for a store named "Natal"; a name that already starts with
 * "Loja" stays as it is.
 *
 * @example storeWords("Natal") // "Loja Natal"
 */
export function storeWords(name: string): string {
  return /^loja\b/i.test(name.trim()) ? name.trim() : `Loja ${name.trim()}`
}

/**
 * A sale's units as receipt lines: one line per variant and price, in the
 * order they were first read, with how many and their total.
 *
 * @example groupItems(sale.lines) // [{ name: "Kaiak · 100 ml", quantity: 2, unitCents: 13990, totalCents: 27980 }]
 */
export function groupItems(lines: readonly SaleLine[]): ReceiptItem[] {
  const groups = new Map<string, ReceiptItem>()
  for (const line of lines) {
    const key = `${line.variant.id}:${line.unit_price_cents}`
    const group = groups.get(key)
    if (group) {
      group.quantity += 1
      group.totalCents += line.unit_price_cents
      continue
    }
    groups.set(key, {
      name: variantTitle(line.variant),
      quantity: 1,
      unitCents: line.unit_price_cents,
      totalCents: line.unit_price_cents,
    })
  }
  return [...groups.values()]
}

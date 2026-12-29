import { wrapToLines, type TextStyle } from "@/components/labels/label-text"
import {
  MM_PER_PT,
  printableText,
  textWidthMm,
  type DrawOp,
  type DrawnPage,
} from "@/lib/page-drawing"
import type { PrintableImage } from "@/lib/print-image"
import { formatBrl } from "@/utils/money"

import { logoSizeMm } from "./receipt-logo"
import type {
  ReceiptDocument,
  ReceiptItem,
  ReceiptRow,
  ReceiptSection,
} from "./receipt-model"

// A receipt as PDF pages (data in mm, written by `lib/label-pdf.ts`): A4
// portrait with the receipt in a 90 mm column down the middle. She prints
// on ordinary A4 (no receipt printer yet): A4 pages print at 100% on any
// printer, the column reads like a till receipt and can be cut out. Text is
// measured with the PDF fonts' own widths, so names wrap inside the column
// and amounts line up on its right edge. Blocks (an item, a row with its
// note, a heading with the row after it) never split across pages; pages
// after the first repeat the title, and every page says "Página n de N"
// when there is more than one. Loaded only when "Recibo em PDF" is pressed.

export const RECEIPT_LAYOUT = {
  widthMm: 210,
  heightMm: 297,
  left: 60,
  width: 90,
  top: 15,
  bottom: 15,
} as const

const COMPANY: TextStyle = { font: "text-bold", sizePt: 14 }
const BODY: TextStyle = { font: "text", sizePt: 10 }
const BOLD: TextStyle = { font: "text-bold", sizePt: 10 }
const STRONG: TextStyle = { font: "text-bold", sizePt: 11 }
const SMALL: TextStyle = { font: "text", sizePt: 8.5 }

/** Between a label and its amount, and after each block, in mm. */
const GAP_MM = 3
const AFTER_MM = 1.2
const RULE_HEIGHT_MM = 4
const AFTER_LOGO_MM = 3
/** Rules are inset by half their stroke, so their ink stays in the column. */
const RULE_WIDTH_MM = 0.2

type Block = {
  height: number
  draw: (top: number) => DrawOp[]
  /** A heading: moves to the next page with the block after it. */
  keepWithNext?: boolean
}

function em(style: TextStyle): number {
  return style.sizePt * MM_PER_PT
}

function lineHeight(style: TextStyle): number {
  return em(style) * 1.35
}

function widthOf(text: string, style: TextStyle): number {
  return textWidthMm(text, style.font, style.sizePt)
}

/** One printable line whose 1.35 em slot starts at `top` (baseline: ascent + half the leading). */
function textOp(
  text: string,
  x: number,
  top: number,
  style: TextStyle
): DrawOp {
  return {
    kind: "text",
    text,
    x,
    y: top + em(style) * 0.93,
    font: style.font,
    sizePt: style.sizePt,
  }
}

function wrapped(raw: string, width: number, style: TextStyle): string[] {
  return wrapToLines(printableText(raw), width, style, Number.POSITIVE_INFINITY)
}

/** Lines of text, centred in the column or at its left edge. */
function textBlock(
  raw: string,
  style: TextStyle,
  align: "left" | "center"
): Block {
  const { left, width } = RECEIPT_LAYOUT
  const lines = wrapped(raw, width, style)
  const step = lineHeight(style)
  const xOf = (line: string) =>
    align === "left" ? left : left + (width - widthOf(line, style)) / 2
  return {
    height: lines.length * step + AFTER_MM,
    draw: (top) =>
      lines.map((line, at) => textOp(line, xOf(line), top + at * step, style)),
  }
}

/** The company's logo, centred in the column. */
function logoBlock(logo: PrintableImage): Block {
  const { left, width } = RECEIPT_LAYOUT
  const size = logoSizeMm(logo)
  const x = left + (width - size.width) / 2
  return {
    height: size.height + AFTER_LOGO_MM,
    draw: (top) => [{ kind: "image", jpeg: logo.jpeg, x, y: top, ...size }],
  }
}

function ruleBlock(): Block {
  const { left, width } = RECEIPT_LAYOUT
  return {
    height: RULE_HEIGHT_MM,
    draw: (top) => [
      {
        kind: "line",
        x1: left + RULE_WIDTH_MM / 2,
        y1: top + RULE_HEIGHT_MM / 2,
        x2: left + width - RULE_WIDTH_MM / 2,
        y2: top + RULE_HEIGHT_MM / 2,
        widthMm: RULE_WIDTH_MM,
      },
    ],
  }
}

/**
 * A label wrapped on the left, its amount on the right of the first line,
 * and an optional smaller note under it across the column.
 */
function amountBlock(
  row: { label: string; amount: string; note: string | null },
  style: TextStyle
): Block {
  const { left, width } = RECEIPT_LAYOUT
  const amount = printableText(row.amount)
  const amountWidth = amount === "" ? 0 : widthOf(amount, style) + GAP_MM
  const labels = wrapped(row.label, width - amountWidth, style)
  const notes = row.note ? wrapped(row.note, width, SMALL) : []
  const step = lineHeight(style)
  const noteTop = labels.length * step
  return {
    height: noteTop + notes.length * lineHeight(SMALL) + AFTER_MM,
    draw: (top) => [
      ...labels.map((line, at) => textOp(line, left, top + at * step, style)),
      ...(amount === ""
        ? []
        : [textOp(amount, left + width - widthOf(amount, style), top, style)]),
      ...notes.map((line, at) =>
        textOp(line, left, top + noteTop + at * lineHeight(SMALL), SMALL)
      ),
    ],
  }
}

function itemBlock(item: ReceiptItem): Block {
  const each =
    item.quantity > 1 ? `${item.quantity} × ${formatBrl(item.unitCents)}` : null
  return amountBlock(
    { label: item.name, amount: formatBrl(item.totalCents), note: each },
    BODY
  )
}

function rowBlock(row: ReceiptRow): Block {
  return amountBlock(row, row.strong ? STRONG : BODY)
}

function sectionBlocks(section: ReceiptSection): Block[] {
  if (section.kind === "items") return section.items.map(itemBlock)
  const heading = section.heading
    ? [{ ...textBlock(section.heading, BOLD, "left"), keepWithNext: true }]
    : []
  return [...heading, ...section.rows.map(rowBlock)]
}

function headingBlocks(
  receipt: ReceiptDocument,
  logo: PrintableImage | null
): Block[] {
  const customer = receipt.customer
    ? [textBlock(`Cliente: ${receipt.customer}`, BODY, "left")]
    : []
  return [
    ...(logo ? [logoBlock(logo)] : []),
    textBlock(receipt.company, COMPANY, "center"),
    textBlock(receipt.store, BODY, "center"),
    ruleBlock(),
    textBlock(receipt.title, BOLD, "left"),
    textBlock(receipt.moment, BODY, "left"),
    ...customer,
  ]
}

function receiptBlocks(
  receipt: ReceiptDocument,
  issuedAt: string,
  logo: PrintableImage | null
): Block[] {
  return [
    ...headingBlocks(receipt, logo),
    ...receipt.sections.flatMap((section) => [
      ruleBlock(),
      ...sectionBlocks(section),
    ]),
    ruleBlock(),
    textBlock(`Emitido em ${issuedAt}`, SMALL, "center"),
    textBlock("Este recibo não é documento fiscal.", SMALL, "center"),
  ]
}

/** What pages after the first start with: the title, then a rule. */
function continuationBlock(receipt: ReceiptDocument): Block {
  const title = textBlock(`${receipt.title} (continuação)`, SMALL, "left")
  const rule = ruleBlock()
  return {
    height: title.height + rule.height,
    draw: (top) => [...title.draw(top), ...rule.draw(top + title.height)],
  }
}

/** Blocks top to bottom, a new page when the next one (and what it keeps with) doesn't fit. */
function paginate(blocks: readonly Block[], continuation: Block): DrawOp[][] {
  const { top, heightMm, bottom } = RECEIPT_LAYOUT
  const pages: DrawOp[][] = []
  let ops: DrawOp[] = []
  let y = top
  let fresh = true
  blocks.forEach((block, at) => {
    const kept = block.keepWithNext ? (blocks[at + 1]?.height ?? 0) : 0
    if (!fresh && y + block.height + kept > heightMm - bottom) {
      pages.push(ops)
      ops = continuation.draw(top)
      y = top + continuation.height
    }
    ops.push(...block.draw(y))
    y += block.height
    fresh = false
  })
  return [...pages, ops]
}

function pageNumber(index: number, count: number): DrawOp[] {
  if (count === 1) return []
  const { left, width, heightMm, bottom } = RECEIPT_LAYOUT
  const text = `Página ${index + 1} de ${count}`
  const x = left + (width - widthOf(text, SMALL)) / 2
  return [textOp(text, x, heightMm - bottom + 4, SMALL)]
}

/**
 * The receipt's pages. `issuedAt` ("10/12/2026, 14:35") is printed at the
 * end: states and balances are as of then. The logo goes above the company's
 * name on the first page; `null` when there is none (or it didn't load).
 *
 * @example receiptPages(saleReceipt(sale, company), formatMoment(new Date().toISOString()), logo)
 */
export function receiptPages(
  receipt: ReceiptDocument,
  issuedAt: string,
  logo: PrintableImage | null
): DrawnPage[] {
  const pages = paginate(
    receiptBlocks(receipt, issuedAt, logo),
    continuationBlock(receipt)
  )
  return pages.map((ops, index) => ({
    widthMm: RECEIPT_LAYOUT.widthMm,
    heightMm: RECEIPT_LAYOUT.heightMm,
    ops: [...ops, ...pageNumber(index, pages.length)],
  }))
}

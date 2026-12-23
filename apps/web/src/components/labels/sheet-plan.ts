import type { DrawOp, DrawnPage } from "@/lib/page-drawing"
import type { QrSymbol } from "@/lib/qr-code"

import { drawLabel, type PrintableLabel } from "./label-design"
import {
  labelSlots,
  labelsPerPage,
  pageCount,
  type LabelLayout,
} from "./label-layouts"
import { unitQrPayload } from "./unit-code"

// Whole sheets: every label (times its copies) in its slot, page by page,
// plus the cut lines of plain-paper layouts.

export type SheetRequest = {
  labels: readonly PrintableLabel[]
  layout: LabelLayout
  /** Positions already used on the first sheet. */
  skip: number
  /** Labels per unit (a box and its bottle, a spare). */
  copies: number
  /**
   * Two units per label of the roll ("2 por etiqueta", the company's
   * setting). Only a layout with `halves` prints them: see `printsHalves`.
   */
  twoPerLabel?: boolean
}

/** Turns a QR payload into its symbol (`encodeQr`, injected so plans stay testable). */
export type QrEncode = (payload: string) => QrSymbol

/** Copies stay together: A, A, B, B — the order she sticks them on. */
export function withCopies(
  labels: readonly PrintableLabel[],
  copies: number
): PrintableLabel[] {
  if (!Number.isInteger(copies) || copies < 1) {
    throw new Error(`copies ${copies} is not a whole number of at least 1`)
  }
  return labels.flatMap((label) => Array.from({ length: copies }, () => label))
}

/** @example labelCount({ labels: [a, b], copies: 2, … }) // 4 */
export function labelCount(
  request: Pick<SheetRequest, "labels" | "copies">
): number {
  return request.labels.length * request.copies
}

/**
 * The pages to print, each with its drawing.
 *
 * @example planSheets({ labels, layout: LABEL_LAYOUTS["pimaco-a4249"], skip: 0, copies: 1 }, encodeQr)
 */
export function planSheets(
  request: SheetRequest,
  encode: QrEncode
): DrawnPage[] {
  const { layout, skip } = request
  const labels = withCopies(request.labels, request.copies)
  const pages = Array.from(
    { length: pageCount(layout, labels.length, skip) },
    () => ({
      widthMm: layout.page.widthMm,
      heightMm: layout.page.heightMm,
      ops: cutLines(layout),
    })
  )
  const symbols = new Map<string, QrSymbol>()
  for (const [index, slot] of labelSlots(
    layout,
    labels.length,
    skip
  ).entries()) {
    const label = labels[index]
    const page = pages[slot.page]
    if (!label || !page) continue
    const symbol = symbols.get(label.code) ?? encode(unitQrPayload(label.code))
    symbols.set(label.code, symbol)
    page.ops.push(
      ...drawLabel(label, layout.design, layout.label, symbol, {
        x: slot.xMm,
        y: slot.yMm,
      })
    )
  }
  return pages
}

/**
 * Only the labels that land on the first sheet: what the preview draws,
 * without planning (and encoding) a long entry's other sheets.
 *
 * @example planSheets(firstSheetOnly(request), encodeQr) // one page
 */
export function firstSheetOnly(request: SheetRequest): SheetRequest {
  const room = labelsPerPage(request.layout) - request.skip
  return {
    ...request,
    labels: withCopies(request.labels, request.copies).slice(0, room),
    copies: 1,
  }
}

/** Hairline grid along every label edge of a plain-paper layout. */
export function cutLines(layout: LabelLayout): DrawOp[] {
  if (!layout.cutLines) return []
  const { columns, rows, leftMm, topMm, pitchXMm, pitchYMm } = layout.grid
  const right = leftMm + (columns - 1) * pitchXMm + layout.label.widthMm
  const bottom = topMm + (rows - 1) * pitchYMm + layout.label.heightMm
  return [
    ...Array.from({ length: columns + 1 }, (_, i) =>
      cutLine(leftMm + i * pitchXMm, topMm, leftMm + i * pitchXMm, bottom)
    ),
    ...Array.from({ length: rows + 1 }, (_, j) =>
      cutLine(leftMm, topMm + j * pitchYMm, right, topMm + j * pitchYMm)
    ),
  ]
}

/** Thin enough to vanish under the scissors, visible on any printer. */
export const CUT_LINE_WIDTH_MM = 0.1

function cutLine(x1: number, y1: number, x2: number, y2: number): DrawOp {
  return { kind: "line", x1, y1, x2, y2, widthMm: CUT_LINE_WIDTH_MM }
}

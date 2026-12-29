import {
  FONT_EXTENT,
  MM_PER_PT,
  type DrawOp,
  type MmRect,
  type PageFont,
} from "@/lib/page-drawing"
import type { QrSymbol } from "@/lib/qr-code"

import type { LabelDesign } from "./label-layouts"
import {
  fitDetail,
  productText,
  truncateToWidth,
  wrapToLines,
  type TextStyle,
} from "./label-text"
import { groupUnitCode } from "./unit-code"

// One label's drawing, in millimetres from the label's top-left corner: the
// QR on the left, vertically centred, with its quiet zone clear of ink;
// the code, product and expiry in a column to its right.

/** What a label shows. Product text and expiry print when there is room. */
export type PrintableLabel = {
  /** The unit code, e.g. "7K3QX9M"; the QR carries "SS1:7K3QX9M". */
  code: string
  productName: string
  variantLabel?: string | null
  lotCode?: string | null
  /** YYYY-MM-DD; printed as "Val. MM/AA". */
  expiresOn?: string | null
  /**
   * The document line the unit came with (an entry's line): two units share
   * a label of two halves only within one line (`pairUnits`).
   */
  pairGroup?: string
}

export type LabelSize = { widthMm: number; heightMm: number }

export type QrPlacement = {
  /** The symbol's modules (without quiet zone). */
  symbol: MmRect
  /** Symbol plus quiet zone: must hold no other ink and stay in the label. */
  quietZone: MmRect
  /** Where the text goes. */
  textColumn: MmRect
}

// Space between text blocks (code, product, detail), in em of the next block.
const BLOCK_GAP_EM = 0.35
// Baseline to baseline. The code is capitals and digits: no descenders to clear.
const LINE_PITCH_EM: Record<PageFont, number> = {
  code: 1,
  text: 1.15,
  "text-bold": 1.15,
}

/**
 * Where the QR and the text column sit on a label of `size`.
 *
 * @example qrPlacement(LABEL_LAYOUTS["pimaco-a4249"].design, { widthMm: 26, heightMm: 15 }).symbol.width // 10.5
 */
export function qrPlacement(
  design: LabelDesign,
  size: LabelSize,
  modules = 21
): QrPlacement {
  const side = modules * design.moduleMm
  const quiet = design.quietModules * design.moduleMm
  const x = Math.max(design.marginMm, quiet, design.qrLeftMm ?? 0)
  const y = (size.heightMm - side) / 2
  const textX = x + side + quiet
  return {
    symbol: { x, y, width: side, height: side },
    quietZone: {
      x: x - quiet,
      y: y - quiet,
      width: side + 2 * quiet,
      height: side + 2 * quiet,
    },
    textColumn: {
      x: textX,
      y: design.marginMm,
      width: size.widthMm - design.marginMm - textX,
      height: size.heightMm - 2 * design.marginMm,
    },
  }
}

/**
 * Dark modules as rectangles, one per horizontal run (fewer shapes, same ink).
 *
 * @example qrRects(encodeQr("SS1:7K3QX9M"), { x: 2, y: 2, width: 10.5, height: 10.5 })
 */
export function qrRects(symbol: QrSymbol, box: MmRect): MmRect[] {
  const module = box.width / symbol.size
  const rects: MmRect[] = []
  for (let row = 0; row < symbol.size; row += 1) {
    let column = 0
    while (column < symbol.size) {
      if (!symbol.isDark(column, row)) {
        column += 1
        continue
      }
      const start = column
      while (column < symbol.size && symbol.isDark(column, row)) column += 1
      rects.push({
        x: box.x + start * module,
        y: box.y + row * module,
        width: (column - start) * module,
        height: module,
      })
    }
  }
  return rects
}

/** Lines in one style, stacked under the previous block. */
export type TextBlock = { lines: string[]; style: TextStyle }

/**
 * The text column's blocks, top to bottom, each line fitted to the column's
 * width: the code always, then as many product lines as the height leaves
 * next to the expiry, then the expiry if it still fits.
 */
function textBlocks(
  label: PrintableLabel,
  design: LabelDesign,
  column: MmRect
): TextBlock[] {
  const codeStyle: TextStyle = { font: "code", sizePt: design.code.sizePt }
  const [head, tail] = groupUnitCode(label.code)
  const codeLines = design.code.lines === 2 ? [head, tail] : [`${head} ${tail}`]
  const code = {
    lines: codeLines.map((line) =>
      truncateToWidth(line, column.width, codeStyle)
    ),
    style: codeStyle,
  }
  const detailStyle: TextStyle = {
    font: "text-bold",
    sizePt: design.detailSizePt,
  }
  const detail = {
    lines: [fitDetail(label, column.width, detailStyle)],
    style: detailStyle,
  }
  const productStyle: TextStyle = { font: "text", sizePt: design.detailSizePt }
  const product = productText(label.productName, label.variantLabel)
  for (let lines = design.productLines; lines >= 0; lines -= 1) {
    const blocks = withText([
      code,
      {
        lines: wrapToLines(product, column.width, productStyle, lines),
        style: productStyle,
      },
      detail,
    ])
    if (stackFromTop(blocks, 0).height <= column.height) return blocks
  }
  return [code]
}

function withText(blocks: TextBlock[]): TextBlock[] {
  return blocks.filter((block) => block.lines.some((line) => line !== ""))
}

function emMm(style: TextStyle): number {
  return style.sizePt * MM_PER_PT
}

/**
 * The height `blocks` take stacked, gaps included.
 *
 * @example textStackHeight([{ lines: ["7K3", "QX9M"], style: { font: "code", sizePt: 9 } }]) // ≈ 5.68
 */
export function textStackHeight(blocks: TextBlock[]): number {
  return stackFromTop(blocks, 0).height
}

/** Text ops stacked from y = 0, and the height they take. */
function stackFromTop(
  blocks: TextBlock[],
  x: number
): { ops: DrawOp[]; height: number } {
  const ops: DrawOp[] = []
  let top = 0
  for (const [index, block] of blocks.entries()) {
    const em = emMm(block.style)
    const extent = FONT_EXTENT[block.style.font]
    const pitch = LINE_PITCH_EM[block.style.font]
    if (index > 0) top += BLOCK_GAP_EM * em
    for (const [lineIndex, line] of block.lines.entries()) {
      ops.push(
        textOp(
          line,
          x,
          top + (extent.ascent + lineIndex * pitch) * em,
          block.style
        )
      )
    }
    top +=
      (extent.ascent + (block.lines.length - 1) * pitch + extent.descent) * em
  }
  return { ops, height: top }
}

/**
 * Text ops centred vertically in the column; baselines in label coordinates.
 *
 * @example stackText(blocks, placement.textColumn)
 */
export function stackText(blocks: TextBlock[], column: MmRect): DrawOp[] {
  const { ops, height } = stackFromTop(blocks, column.x)
  const offset = column.y + Math.max(0, (column.height - height) / 2)
  return ops.map((op) =>
    op.kind === "text" ? { ...op, y: op.y + offset } : op
  )
}

function textOp(text: string, x: number, y: number, style: TextStyle): DrawOp {
  return { kind: "text", text, x, y, font: style.font, sizePt: style.sizePt }
}

/**
 * Everything one label draws, offset to its slot on the page.
 *
 * @example drawLabel(label, layout.design, layout.label, encodeQr("SS1:7K3QX9M"), { x: 8, y: 13.5 })
 */
export function drawLabel(
  label: PrintableLabel,
  design: LabelDesign,
  size: LabelSize,
  symbol: QrSymbol,
  origin: { x: number; y: number }
): DrawOp[] {
  const placement = qrPlacement(design, size, symbol.size)
  const local: DrawOp[] = [
    { kind: "fill", rects: qrRects(symbol, placement.symbol) },
    ...stackText(
      textBlocks(label, design, placement.textColumn),
      placement.textColumn
    ),
  ]
  return local.map((op) => translate(op, origin))
}

function translate(op: DrawOp, by: { x: number; y: number }): DrawOp {
  switch (op.kind) {
    case "fill":
      return {
        ...op,
        rects: op.rects.map((rect) => ({
          ...rect,
          x: rect.x + by.x,
          y: rect.y + by.y,
        })),
      }
    case "image":
    case "text":
      return { ...op, x: op.x + by.x, y: op.y + by.y }
    default:
      return {
        ...op,
        x1: op.x1 + by.x,
        y1: op.y1 + by.y,
        x2: op.x2 + by.x,
        y2: op.y2 + by.y,
      }
  }
}

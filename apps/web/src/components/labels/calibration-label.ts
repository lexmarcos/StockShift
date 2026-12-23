import type { DrawOp, MmRect, PageFont } from "@/lib/page-drawing"

import type { LabelLayout } from "./label-layouts"
import type { PrinterIdentity } from "./label-printer"
import { truncateToWidth } from "./label-text"
import {
  rasterizeLabel,
  rollGeometry,
  rollOf,
  type LabelBitmap,
  type TextInk,
} from "./roll-raster"

// "Imprimir etiqueta de teste": one label that settles, on the first real
// print, what no test here can: where the head's dots land on the label
// (mm ticks from each edge, a frame 1 mm in), which side leaves the printer
// first (the arrow; niimbluelib's "left" prints the bitmap's left edge
// first) and what the printer said about itself.

const DOT_MM = 0.125
const FRAME_INSET_MM = 1

function rect(x: number, y: number, width: number, height: number): MmRect {
  return { x, y, width, height }
}

/** Longer every 5 and 10 mm, like a ruler. */
function tickLengthMm(mm: number): number {
  if (mm % 10 === 0) return 2
  return mm % 5 === 0 ? 1.5 : 0.75
}

/** Ticks every millimetre from the top edge (along the feed) and the left edge (across the head). */
function ticks(widthMm: number, heightMm: number): MmRect[] {
  const length = tickLengthMm
  const along = Array.from({ length: Math.floor(widthMm) + 1 }, (_, mm) =>
    rect(Math.min(mm, widthMm - DOT_MM), 0, DOT_MM, length(mm))
  )
  const across = Array.from({ length: Math.floor(heightMm) + 1 }, (_, mm) =>
    rect(0, Math.min(mm, heightMm - DOT_MM), length(mm) / 2, DOT_MM)
  )
  return [...along, ...across]
}

function frame(widthMm: number, heightMm: number): MmRect[] {
  const inset = FRAME_INSET_MM
  const right = widthMm - inset - DOT_MM
  const bottom = heightMm - inset - DOT_MM
  return [
    rect(inset, inset, widthMm - 2 * inset, DOT_MM),
    rect(inset, bottom, widthMm - 2 * inset, DOT_MM),
    rect(inset, inset, DOT_MM, heightMm - 2 * inset),
    rect(right, inset, DOT_MM, heightMm - 2 * inset),
  ]
}

/** An arrow pointing left, tip at (3, 6) mm: the edge that comes out first. */
function arrow(): MmRect[] {
  const tipX = 3
  const midY = 6
  const head = Array.from({ length: 12 }, (_, step) =>
    rect(
      tipX + step * DOT_MM,
      midY - step * DOT_MM,
      DOT_MM,
      (2 * step + 1) * DOT_MM
    )
  )
  return [...head, rect(tipX + 1.5, midY - 0.25, 7, 0.5)]
}

function text(
  line: string,
  x: number,
  y: number,
  font: PageFont,
  widthMm: number
): DrawOp {
  const sizePt = 6
  const fitted = truncateToWidth(line, widthMm, { font, sizePt })
  return { kind: "text", text: fitted, x, y, font, sizePt }
}

function shown(value: string | number | null): string {
  return value === null ? "?" : String(value)
}

/** What the printer said, on four short lines (6 pt, 24 mm). */
function identityLines(identity: PrinterIdentity): string[] {
  return [
    `${shown(identity.model)} · ${shown(identity.dpi)} dpi`,
    `Cabeça: ${shown(identity.headDots)} pontos`,
    `Firmware ${shown(identity.firmware)}`,
    `Protocolo ${shown(identity.protocolVersion)} · ${shown(identity.task)}`,
  ]
}

/**
 * The test label's bitmap for `layout`'s roll at its dpi.
 *
 * @example calibrationBitmap(LABEL_LAYOUTS["niimbot-d110-12x40"], identity, canvasTextInk)
 */
export function calibrationBitmap(
  layout: LabelLayout,
  identity: PrinterIdentity,
  ink: TextInk
): LabelBitmap {
  const { widthMm, heightMm } = layout.label
  const textX = 13
  const textWidth = widthMm - FRAME_INSET_MM - 0.5 - textX
  const ops: DrawOp[] = [
    {
      kind: "fill",
      rects: [
        ...ticks(widthMm, heightMm),
        ...frame(widthMm, heightMm),
        ...arrow(),
      ],
    },
    ...identityLines(identity).map((line, index) =>
      // 2.1 mm apart: 6 pt lines' ink is 1.97 mm tall; below the 2 mm ticks.
      text(
        line,
        textX,
        3.9 + index * 2.1,
        index === 0 ? "text-bold" : "text",
        textWidth
      )
    ),
    text("saída", 3, 9.4, "text-bold", 8),
  ]
  const inside = rect(
    FRAME_INSET_MM + DOT_MM,
    FRAME_INSET_MM + DOT_MM,
    widthMm - 2 * (FRAME_INSET_MM + DOT_MM),
    heightMm - 2 * (FRAME_INSET_MM + DOT_MM)
  )
  return rasterizeLabel(
    ops,
    rollGeometry(layout, rollOf(layout).dpi),
    ink,
    inside
  )
}

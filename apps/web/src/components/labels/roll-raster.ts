import {
  MM_PER_PT,
  textWidthMm,
  type DrawOp,
  type MmRect,
  type PageFont,
} from "@/lib/page-drawing"

import type { LabelLayout, RollPrinter } from "./label-layouts"

// A roll label as the thermal printer prints it: one bit per dot, black or
// white, nothing in between (niimbluelib inks every pixel that isn't pure
// white, so grey edges would print as black blobs). The same drawing as the
// PDF and the preview (`drawLabel`, in mm), replayed in dots: QR modules
// straight into the bits, snapped to whole dots; text through a `TextInk`
// (a canvas in the browser), thresholded and clipped to the text column.

/** Landscape: `width` dots along the feed, `height` dots across the head. */
export type LabelBitmap = {
  width: number
  height: number
  /** Row by row from the top-left, 1 = ink. */
  bits: Uint8Array
}

export type RollGeometry = {
  dpi: number
  /** Dots per millimetre on each axis (whole dots per label side). */
  dotsPerMm: number
  width: number
  height: number
}

/** One line of text in dots; `y` is the baseline, `maxWidth` its measured width. */
export type DotText = {
  text: string
  x: number
  y: number
  font: PageFont
  sizePx: number
  maxWidth: number
}

/** Paints text lines on a `width` × `height` white field; returns 1 where ink is. */
export type TextInk = (
  texts: readonly DotText[],
  size: { width: number; height: number }
) => Uint8Array

/**
 * The label's size in printer dots at `dpi`.
 *
 * @example rollGeometry(LABEL_LAYOUTS["niimbot-d110-12x40"], 203) // { width: 320, height: 96, dotsPerMm: 8, dpi: 203 }
 */
export function rollGeometry(layout: LabelLayout, dpi: number): RollGeometry {
  const width = Math.round((layout.label.widthMm * dpi) / 25.4)
  return {
    dpi,
    dotsPerMm: width / layout.label.widthMm,
    width,
    height: Math.round((layout.label.heightMm * dpi) / 25.4),
  }
}

/** The roll settings of a layout that has them, or an error naming it. */
export function rollOf(layout: LabelLayout): RollPrinter {
  if (!layout.roll) {
    throw new Error(`layout ${layout.id} is not a roll printer's: no "roll"`)
  }
  return layout.roll
}

/** @example blankBitmap(320, 96).bits.length // 30720 */
export function blankBitmap(width: number, height: number): LabelBitmap {
  return { width, height, bits: new Uint8Array(width * height) }
}

/**
 * Inks a rectangle given in dots, clipped to the bitmap.
 *
 * @example inkRect(bitmap, { x: 0, y: 0, width: 3, height: 3 })
 */
export function inkRect(bitmap: LabelBitmap, rect: MmRect): void {
  const top = Math.max(0, rect.y)
  const bottom = Math.min(bitmap.height, rect.y + rect.height)
  const left = Math.max(0, rect.x)
  const right = Math.min(bitmap.width, rect.x + rect.width)
  for (let y = top; y < bottom; y += 1) {
    bitmap.bits.fill(1, y * bitmap.width + left, y * bitmap.width + right)
  }
}

/**
 * A fill's rectangles in whole dots. The first rectangle's corner is snapped
 * once and every other edge is placed from it: a symbol that lands on half a
 * dot (96 − 63 is odd) moves by half a dot, but every module keeps the same
 * width instead of alternating 3 and 4 dots.
 */
function snappedRects(rects: readonly MmRect[], scale: number): MmRect[] {
  const first = rects[0]
  if (!first) return []
  const originX = Math.min(...rects.map((rect) => rect.x))
  const originY = Math.min(...rects.map((rect) => rect.y))
  const baseX = Math.round(originX * scale)
  const baseY = Math.round(originY * scale)
  const at = (value: number, origin: number, base: number) =>
    base + Math.round((value - origin) * scale)
  return rects.map((rect) => {
    const x = at(rect.x, originX, baseX)
    const y = at(rect.y, originY, baseY)
    return {
      x,
      y,
      width: at(rect.x + rect.width, originX, baseX) - x,
      height: at(rect.y + rect.height, originY, baseY) - y,
    }
  })
}

function dotText(
  op: Extract<DrawOp, { kind: "text" }>,
  scale: number
): DotText {
  return {
    text: op.text,
    x: op.x * scale,
    y: op.y * scale,
    font: op.font,
    sizePx: op.sizePt * MM_PER_PT * scale,
    maxWidth: textWidthMm(op.text, op.font, op.sizePt) * scale,
  }
}

/** Text ink inside `clip` (dots) merged into the bitmap; none outside it. */
function inkText(bitmap: LabelBitmap, mask: Uint8Array, clip: MmRect): void {
  const left = Math.max(0, Math.floor(clip.x))
  const right = Math.min(bitmap.width, Math.ceil(clip.x + clip.width))
  const top = Math.max(0, Math.floor(clip.y))
  const bottom = Math.min(bitmap.height, Math.ceil(clip.y + clip.height))
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const index = y * bitmap.width + x
      if (mask[index]) bitmap.bits[index] = 1
    }
  }
}

/**
 * A label's drawing (mm, from its top-left corner) as a 1-bit bitmap.
 * `textClip` (mm) is where text may ink: the text column (or each half's),
 * so a fallback font's overhang never reaches a QR's quiet zone.
 *
 * @example rasterizeLabel(drawLabel(label, design, size, symbol, { x: 0, y: 0 }), geometry, canvasTextInk, placement.textColumn)
 */
export function rasterizeLabel(
  ops: readonly DrawOp[],
  geometry: RollGeometry,
  ink: TextInk,
  textClip: MmRect | readonly MmRect[]
): LabelBitmap {
  const bitmap = blankBitmap(geometry.width, geometry.height)
  const scale = geometry.dotsPerMm
  const texts: DotText[] = []
  for (const op of ops) {
    if (op.kind === "fill") {
      for (const rect of snappedRects(op.rects, scale)) inkRect(bitmap, rect)
    } else if (op.kind === "text") {
      texts.push(dotText(op, scale))
    }
  }
  if (texts.length > 0) {
    const mask = ink(texts, { width: bitmap.width, height: bitmap.height })
    const clips = "x" in textClip ? [textClip] : textClip
    for (const clip of clips) inkText(bitmap, mask, scaled(clip, scale))
  }
  return bitmap
}

function scaled(rect: MmRect, scale: number): MmRect {
  return {
    x: rect.x * scale,
    y: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  }
}

/** @example isInked(bitmap, 16, 17) // true on the QR's top-left finder */
export function isInked(bitmap: LabelBitmap, x: number, y: number): boolean {
  return bitmap.bits[y * bitmap.width + x] === 1
}

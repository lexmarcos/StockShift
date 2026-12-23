import { textWidthMm, type DrawOp, type MmRect } from "@/lib/page-drawing"
import type { QrSymbol } from "@/lib/qr-code"

import {
  qrRects,
  stackText,
  textStackHeight,
  type LabelSize,
  type PrintableLabel,
  type QrPlacement,
  type TextBlock,
} from "./label-design"
import type { HalvesDesign, LabelDesign, LabelLayout } from "./label-layouts"
import { shortExpiryText, truncateToWidth, type TextStyle } from "./label-text"
import { groupUnitCode } from "./unit-code"

// "2 por etiqueta": two units on one label of the roll, cut apart with
// scissors along a dashed guide in the middle. Each half is mirrored —
// [QR | text] on the left, [text | QR] on the right — so each QR keeps the
// whole layout's distance from its outer edge (feed drift as with one unit
// per label) and the cut falls between the two text columns, far from any
// quiet zone (CLAUDE.md "Labels", "Two per label").

export type HalfSide = "left" | "right"

/** One physical label: a unit per half, the right one blank when null. */
export type LabelPair = { left: PrintableLabel; right: PrintableLabel | null }

/** A layout that can print halves, with its halves' design. */
export type HalvesLayout = LabelLayout & { halves: HalvesDesign }

/** @example hasHalves(LABEL_LAYOUTS["niimbot-d110-12x40"]) // true */
export function hasHalves(layout: LabelLayout): layout is HalvesLayout {
  return layout.halves !== undefined
}

/**
 * Where one half's QR and text column sit on the whole label (mm from its
 * top-left corner). The text column runs from the quiet zone to
 * `cutClearanceMm` before the middle.
 *
 * @example halfPlacement(layout.design, layout.halves, layout.label, "right").quietZone.x // 28.625
 */
export function halfPlacement(
  design: LabelDesign,
  halves: HalvesDesign,
  size: LabelSize,
  side: HalfSide,
  modules = 21
): QrPlacement {
  const sideMm = modules * design.moduleMm
  const quiet = design.quietModules * design.moduleMm
  const fromEdge = Math.max(design.marginMm, quiet, design.qrLeftMm ?? 0)
  const x = side === "left" ? fromEdge : size.widthMm - fromEdge - sideMm
  const y = (size.heightMm - sideMm) / 2
  const quietZone = {
    x: x - quiet,
    y: y - quiet,
    width: sideMm + 2 * quiet,
    height: sideMm + 2 * quiet,
  }
  return {
    symbol: { x, y, width: sideMm, height: sideMm },
    quietZone,
    textColumn: halfTextColumn(design, halves, size, side, quietZone),
  }
}

function halfTextColumn(
  design: LabelDesign,
  halves: HalvesDesign,
  size: LabelSize,
  side: HalfSide,
  quietZone: MmRect
): MmRect {
  const cut = size.widthMm / 2
  const left =
    side === "left"
      ? quietZone.x + quietZone.width
      : cut + halves.cutClearanceMm
  const right = side === "left" ? cut - halves.cutClearanceMm : quietZone.x
  return {
    x: left,
    y: design.marginMm,
    width: right - left,
    height: size.heightMm - 2 * design.marginMm,
  }
}

/**
 * Both halves' text columns: where a rasterized pair may ink text.
 *
 * @example halvesTextColumns(layout).length // 2
 */
export function halvesTextColumns(
  layout: HalvesLayout,
  modules = 21
): MmRect[] {
  return (["left", "right"] as const).map(
    (side) =>
      halfPlacement(layout.design, layout.halves, layout.label, side, modules)
        .textColumn
  )
}

/**
 * The code on two lines, then the bare expiry when the column has room for
 * all of it (never cut: a truncated date reads as another date).
 */
function halfBlocks(
  label: PrintableLabel,
  halves: HalvesDesign,
  column: MmRect
): TextBlock[] {
  const codeStyle: TextStyle = { font: "code", sizePt: halves.codeSizePt }
  const code: TextBlock = {
    lines: groupUnitCode(label.code).map((line) =>
      truncateToWidth(line, column.width, codeStyle)
    ),
    style: codeStyle,
  }
  if (!label.expiresOn) return [code]
  const expiryStyle: TextStyle = {
    font: "text-bold",
    sizePt: halves.expirySizePt,
  }
  const expiry = shortExpiryText(label.expiresOn)
  const withExpiry = [code, { lines: [expiry], style: expiryStyle }]
  const fits =
    textWidthMm(expiry, expiryStyle.font, expiryStyle.sizePt) <= column.width &&
    textStackHeight(withExpiry) <= column.height
  return fits ? withExpiry : [code]
}

function drawHalf(
  label: PrintableLabel,
  side: HalfSide,
  layout: HalvesLayout,
  symbol: QrSymbol
): DrawOp[] {
  const placement = halfPlacement(
    layout.design,
    layout.halves,
    layout.label,
    side,
    symbol.size
  )
  return [
    { kind: "fill", rects: qrRects(symbol, placement.symbol) },
    ...stackText(
      halfBlocks(label, layout.halves, placement.textColumn),
      placement.textColumn
    ),
  ]
}

/**
 * The dashed line down the middle, top to bottom, as filled dashes (whole
 * dots on the roll: 2 dots wide, 4 on and 4 off at 203 dpi).
 *
 * @example cutGuide(layout)[0].rects.length // 12 on a 12 mm label
 */
export function cutGuide(layout: HalvesLayout): DrawOp[] {
  const { widthMm, dashMm, gapMm } = layout.halves.cutGuide
  const { widthMm: labelWidth, heightMm } = layout.label
  const pitch = dashMm + gapMm
  const count = Math.ceil(heightMm / pitch)
  // Multiplied, never accumulated: no rounding drift down the label.
  const rects = Array.from({ length: count }, (_, index) => {
    const y = index * pitch
    return {
      x: labelWidth / 2 - widthMm / 2,
      y,
      width: widthMm,
      height: Math.min(dashMm, heightMm - y),
    }
  })
  return [{ kind: "fill", rects }]
}

/**
 * Everything one label of two halves draws, from its top-left corner:
 * the left unit, the right one (none when blank) and the cut guide.
 *
 * @example drawPair({ left: a, right: b }, layout, (code) => encodeQr(unitQrPayload(code)))
 */
export function drawPair(
  pair: LabelPair,
  layout: HalvesLayout,
  symbolOf: (code: string) => QrSymbol
): DrawOp[] {
  return [
    ...drawHalf(pair.left, "left", layout, symbolOf(pair.left.code)),
    ...(pair.right
      ? drawHalf(pair.right, "right", layout, symbolOf(pair.right.code))
      : []),
    ...cutGuide(layout),
  ]
}

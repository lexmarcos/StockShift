import type { QrSymbol } from "@/lib/qr-code"

import { drawLabel, qrPlacement, type PrintableLabel } from "./label-design"
import {
  drawPair,
  halvesTextColumns,
  hasHalves,
  type HalvesLayout,
  type LabelPair,
} from "./label-halves"
import type { LabelLayout } from "./label-layouts"
import { printsHalves } from "./roll-pairs"
import {
  rasterizeLabel,
  rollGeometry,
  type LabelBitmap,
  type TextInk,
} from "./roll-raster"
import type { QrEncode, SheetRequest } from "./sheet-plan"
import { unitQrPayload } from "./unit-code"

// Roll labels one bitmap at a time: a long entry prints for minutes, so a
// label is drawn just before it goes to the printer (or into an image).

/** Draws one label of a run; the same label always gives the same bits. */
export type LabelRenderer = (label: PrintableLabel) => LabelBitmap

/** Draws one physical label of a run: one unit, or two halves. */
export type PairRenderer = (pair: LabelPair) => LabelBitmap

/** Encodes each code once per run. */
function symbolCache(encode: QrEncode): (code: string) => QrSymbol {
  const symbols = new Map<string, QrSymbol>()
  return (code) => {
    const symbol = symbols.get(code) ?? encode(unitQrPayload(code))
    symbols.set(code, symbol)
    return symbol
  }
}

/**
 * A renderer for `layout` at `dpi`, encoding each code once.
 *
 * @example const render = rollLabelRenderer(layout, 203, encodeQr, canvasTextInk); render(labels[0])
 */
export function rollLabelRenderer(
  layout: LabelLayout,
  dpi: number,
  encode: QrEncode,
  ink: TextInk
): LabelRenderer {
  const geometry = rollGeometry(layout, dpi)
  const symbolOf = symbolCache(encode)
  return (label) => {
    const symbol = symbolOf(label.code)
    const ops = drawLabel(label, layout.design, layout.label, symbol, {
      x: 0,
      y: 0,
    })
    const { textColumn } = qrPlacement(layout.design, layout.label, symbol.size)
    return rasterizeLabel(ops, geometry, ink, textColumn)
  }
}

/**
 * A renderer of labels with two halves (`drawPair`) for `layout` at `dpi`.
 *
 * @example const render = rollPairRenderer(layout, 203, encodeQr, canvasTextInk); render({ left: a, right: b })
 */
export function rollPairRenderer(
  layout: HalvesLayout,
  dpi: number,
  encode: QrEncode,
  ink: TextInk
): PairRenderer {
  const geometry = rollGeometry(layout, dpi)
  const symbolOf = symbolCache(encode)
  const clips = halvesTextColumns(layout)
  return (pair) =>
    rasterizeLabel(drawPair(pair, layout, symbolOf), geometry, ink, clips)
}

/**
 * The renderer of a run's labels: halves when the run prints them (each
 * label a pair), else one unit per label (`pair.left`).
 *
 * @example const render = runRenderer(request, 203, encodeQr, canvasTextInk)
 */
export function runRenderer(
  request: SheetRequest,
  dpi: number,
  encode: QrEncode,
  ink: TextInk
): PairRenderer {
  const { layout } = request
  if (printsHalves(request) && hasHalves(layout)) {
    return rollPairRenderer(layout, dpi, encode, ink)
  }
  const render = rollLabelRenderer(layout, dpi, encode, ink)
  return (pair) => render(pair.left)
}

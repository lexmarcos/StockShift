import type { QrSymbol } from "@/lib/qr-code"

import { drawLabel, qrPlacement, type PrintableLabel } from "./label-design"
import type { LabelLayout } from "./label-layouts"
import {
  rasterizeLabel,
  rollGeometry,
  type LabelBitmap,
  type TextInk,
} from "./roll-raster"
import type { QrEncode } from "./sheet-plan"
import { unitQrPayload } from "./unit-code"

// Roll labels one bitmap at a time: a long entry prints for minutes, so a
// label is drawn just before it goes to the printer (or into an image).

/** Draws one label of a run; the same label always gives the same bits. */
export type LabelRenderer = (label: PrintableLabel) => LabelBitmap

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
  const symbols = new Map<string, QrSymbol>()
  return (label) => {
    const symbol = symbols.get(label.code) ?? encode(unitQrPayload(label.code))
    symbols.set(label.code, symbol)
    const ops = drawLabel(label, layout.design, layout.label, symbol, {
      x: 0,
      y: 0,
    })
    const { textColumn } = qrPlacement(layout.design, layout.label, symbol.size)
    return rasterizeLabel(ops, geometry, ink, textColumn)
  }
}

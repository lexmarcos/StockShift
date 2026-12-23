import type { DrawnPage } from "@/lib/page-drawing"

import { drawPair, hasHalves } from "./label-halves"
import { printsHalves, rollLabels } from "./roll-pairs"
import {
  firstSheetOnly,
  planSheets,
  type QrEncode,
  type SheetRequest,
} from "./sheet-plan"
import { unitQrPayload } from "./unit-code"

/**
 * What the overlay's preview draws: the first sheet, or on a roll the first
 * label (two halves with the cut guide when the run prints them).
 *
 * @example previewPage(request, encodeQr)?.ops
 */
export function previewPage(
  request: SheetRequest,
  encode: QrEncode
): DrawnPage | undefined {
  const { layout } = request
  if (!printsHalves(request) || !hasHalves(layout)) {
    return planSheets(firstSheetOnly(request), encode)[0]
  }
  const [first] = rollLabels({ ...request, labels: request.labels.slice(0, 2) })
  if (!first) return undefined
  return {
    widthMm: layout.page.widthMm,
    heightMm: layout.page.heightMm,
    ops: drawPair(first, layout, (code) => encode(unitQrPayload(code))),
  }
}

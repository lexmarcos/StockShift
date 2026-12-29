// Thin project interface over the PDF writer (CLAUDE.md "Dependencies"):
// jsPDF (MIT). Draws `DrawnPage`s with the PDF standard fonts (nothing to
// embed) and vector QR modules (sharp at any printer resolution). Loaded
// only by the label generator's lazy chunk; the build guard keeps it out of
// the login.
import { jsPDF } from "jspdf"

import type { DrawOp, DrawnPage, PageFont } from "@/lib/page-drawing"

const FONT_FACE: Record<PageFont, [name: string, style: string]> = {
  code: ["courier", "bold"],
  text: ["helvetica", "normal"],
  "text-bold": ["helvetica", "bold"],
}

/** Cut-line grey: visible on any printer, lighter than the labels' ink. */
const CUT_LINE_GREY = 150

function orientationOf(page: DrawnPage): "portrait" | "landscape" {
  // jsPDF swaps width and height to match the orientation it is given.
  return page.widthMm > page.heightMm ? "landscape" : "portrait"
}

/** jsPDF's own "a4" (595.28 × 841.89 pt, the ISO size printers expect) for A4 pages. */
function formatOf(page: DrawnPage): string | number[] {
  const short = Math.min(page.widthMm, page.heightMm)
  const long = Math.max(page.widthMm, page.heightMm)
  return short === 210 && long === 297 ? "a4" : [page.widthMm, page.heightMm]
}

function draw(doc: jsPDF, op: DrawOp): void {
  switch (op.kind) {
    case "fill": {
      // One path for all modules: viewers show no hairline seams between
      // touching rectangles filled together.
      const last = op.rects.length - 1
      op.rects.forEach((rect, index) => {
        doc.rect(
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          index === last ? "F" : null
        )
      })
      return
    }
    case "text": {
      const [name, style] = FONT_FACE[op.font]
      doc.setFont(name, style)
      doc.setFontSize(op.sizePt)
      doc.text(op.text, op.x, op.y)
      return
    }
    case "image":
      doc.addImage(op.jpeg, "JPEG", op.x, op.y, op.width, op.height)
      return
    default:
      doc.setDrawColor(CUT_LINE_GREY)
      doc.setLineWidth(op.widthMm)
      doc.line(op.x1, op.y1, op.x2, op.y2)
  }
}

/**
 * The pages as a PDF file. Viewers are asked not to scale it when printing:
 * a sheet printed "fit to page" shrinks a few percent and the last rows of
 * labels miss their stickers.
 *
 * @example const bytes = renderPdf(planSheets(request, encodeQr), { title: "Etiquetas" })
 */
export function renderPdf(
  pages: readonly DrawnPage[],
  meta: { title: string }
): ArrayBuffer {
  const [first, ...rest] = pages
  if (!first) throw new Error("renderPdf needs at least one page, got none")
  const doc = new jsPDF({
    unit: "mm",
    format: formatOf(first),
    orientation: orientationOf(first),
    compress: true,
  })
  doc.setProperties({ title: meta.title, creator: "StockShift" })
  doc.viewerPreferences({ PrintScaling: "None" })
  doc.setFillColor("#000000")
  first.ops.forEach((op) => draw(doc, op))
  for (const page of rest) {
    doc.addPage(formatOf(page), orientationOf(page))
    page.ops.forEach((op) => draw(doc, op))
  }
  return doc.output("arraybuffer")
}

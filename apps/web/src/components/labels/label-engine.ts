import type { DrawnPage } from "@/lib/page-drawing"

import type { QrEncode } from "./sheet-plan"

// The two libraries behind the labels, each its own chunk, fetched only
// when the print overlay opens: the QR encoder (~4 kB, the preview needs
// it at once) and the PDF writer (~130 kB gzip, fetched in the background
// for "Gerar PDF"). Neither reaches the login (build/login-bundle-budget.ts).

/** Writes pages as a PDF file named `fileName`. */
export type PdfWriter = (pages: readonly DrawnPage[], fileName: string) => File

/** @example const encode = await loadQrEncoder() */
export async function loadQrEncoder(): Promise<QrEncode> {
  const { encodeQr } = await import("@/lib/qr-code")
  return encodeQr
}

/** @example const writePdf = await loadPdfWriter(); writePdf(pages, "etiquetas.pdf") */
export async function loadPdfWriter(): Promise<PdfWriter> {
  const { renderPdf } = await import("@/lib/label-pdf")
  return (pages, fileName) =>
    new File(
      [renderPdf(pages, { title: fileName.replace(/\.pdf$/, "") })],
      fileName,
      {
        type: "application/pdf",
      }
    )
}

/** What the overlay loads, injectable so tests can hold or fail a chunk. */
export type LabelEngineLoaders = {
  loadQrEncoder: () => Promise<QrEncode>
  loadPdfWriter: () => Promise<PdfWriter>
}

export const LABEL_ENGINE: LabelEngineLoaders = { loadQrEncoder, loadPdfWriter }

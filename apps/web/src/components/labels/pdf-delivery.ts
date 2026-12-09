// How the generated PDF reaches a printer, per platform:
// - iPhone/iPad (Safari, installed app): the share sheet has "Imprimir"
//   (AirPrint) and "Salvar em Arquivos". A blob link opened from the
//   installed app may show a blank page, so phones get "Compartilhar" first.
// - Android Chrome: the share sheet sends the file to a PDF viewer, Drive or
//   a printer app; "Baixar PDF" saves it to Downloads, where the viewer has
//   "Imprimir".
// - Computers: "Abrir PDF" shows it in the browser's viewer (Ctrl+P).
// Each is a separate tap after "Gerar PDF": share and new tabs need a fresh
// user gesture, which an awaited generation would have used up.

/** The browser APIs the overlay needs, injectable for tests (jsdom has neither). */
export interface PdfDelivery {
  createUrl(blob: Blob): string
  revokeUrl(url: string): void
  /** Whether the share sheet takes this file (Web Share with files). */
  canShare(file: File): boolean
  /** Resolves "cancelled" when she closed the sheet without choosing. */
  share(file: File): Promise<"shared" | "cancelled">
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}

/** The real thing: object URLs and `navigator.share`. */
export const browserPdfDelivery: PdfDelivery = {
  createUrl: (blob) => URL.createObjectURL(blob),
  revokeUrl: (url) => URL.revokeObjectURL(url),
  canShare: (file) =>
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] }),
  async share(file) {
    try {
      await navigator.share({ files: [file], title: file.name })
      return "shared"
    } catch (error) {
      if (isAbort(error)) return "cancelled"
      throw error
    }
  },
}

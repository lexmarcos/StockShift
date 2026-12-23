// Label images for the Niimbot app, where the browser can't reach the
// printer (no Web Bluetooth: every iPhone browser, Firefox). The share sheet
// takes all of them at once ("Salvar imagens" on iPhone, then the Niimbot
// app opens them from Fotos); where files can't be shared, each downloads.
// The images are ready before the tap: iOS refuses `navigator.share` once an
// await after the tap has used up its user gesture.

export interface ImageDelivery {
  /** Whether the share sheet takes these files (Web Share with files). */
  canShare(files: readonly File[]): boolean
  /** Resolves "cancelled" when she closed the sheet without choosing. */
  share(files: readonly File[]): Promise<"shared" | "cancelled">
  /** Saves each file through a download link. */
  download(files: readonly File[]): void
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}

function downloadOne(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement("a")
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  // The download has started from the link; the URL can go after it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** The real thing: `navigator.share` and download links. */
export const browserImageDelivery: ImageDelivery = {
  canShare: (files) =>
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [...files] }),
  async share(files) {
    try {
      await navigator.share({ files: [...files] })
      return "shared"
    } catch (error) {
      if (isAbort(error)) return "cancelled"
      throw error
    }
  },
  download(files) {
    for (const file of files) downloadOne(file)
  },
}

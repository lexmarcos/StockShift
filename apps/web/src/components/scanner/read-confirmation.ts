import type { ScanResult } from "@/lib/barcode-decoder"

// One blurred frame can give a wrong product barcode whose check digit still
// matches (seen in the store: 7908371662793 read as 4908334166279), because
// one digit catches only 9 in 10 garbled codes. Such misreads don't last:
// the next frames read right, so a code counts once several frames agree.
const FRAMES_TO_AGREE = 3
/** Readings further apart than this don't back each other up. */
const AGREEMENT_WINDOW_MS = 1500

type Sighting = { frames: number; at: number }

function keyOf(result: ScanResult): string {
  return `${result.format}:${result.value}`
}

/**
 * Holds a product barcode back until three frames in a row that show a
 * product barcode show that one. Frames that read nothing don't break the
 * row; one that reads another code does. QR codes pass at once: they carry
 * error correction, so a damaged one fails to read instead of misreading.
 *
 * @example
 * const confirmation = new ReadConfirmation()
 * confirmation.confirm([ean], 0)   // []
 * confirmation.confirm([ean], 100) // []
 * confirmation.confirm([ean], 200) // [ean]
 */
export class ReadConfirmation {
  private sightings = new Map<string, Sighting>()

  /** The codes of one frame that can be trusted by now. */
  confirm(frame: readonly ScanResult[], now: number): ScanResult[] {
    const products = frame.filter((result) => result.format !== "qr_code")
    if (products.length > 0) this.record(products, now)
    return frame.filter(
      (result) => result.format === "qr_code" || this.isConfirmed(result)
    )
  }

  /** Whether a code was just read and still needs more frames to agree. */
  isPending(now: number): boolean {
    return [...this.sightings.values()].some(
      (seen) => seen.frames < FRAMES_TO_AGREE && this.isRecent(seen, now)
    )
  }

  private record(products: readonly ScanResult[], now: number): void {
    const next = new Map<string, Sighting>()
    for (const product of products) {
      const key = keyOf(product)
      const seen = this.sightings.get(key)
      const before = seen && this.isRecent(seen, now) ? seen.frames : 0
      next.set(key, { frames: before + 1, at: now })
    }
    this.sightings = next
  }

  private isConfirmed(result: ScanResult): boolean {
    const seen = this.sightings.get(keyOf(result))
    return seen !== undefined && seen.frames >= FRAMES_TO_AGREE
  }

  private isRecent(seen: Sighting, now: number): boolean {
    return now - seen.at < AGREEMENT_WINDOW_MS
  }
}

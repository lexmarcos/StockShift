// Thin project interface over the QR encoder (CLAUDE.md "Dependencies"):
// lean-qr (MIT, ~4 kB gzip, ISO 18004 encoder). Loaded only by the label
// generator's lazy chunk; the build guard keeps it out of the login.
import { correction, generate } from "lean-qr"

/** A QR symbol as a square grid of modules, without its quiet zone. */
export type QrSymbol = {
  /** Modules per side: 21 for version 1, +4 per version. */
  size: number
  isDark: (x: number, y: number) => boolean
}

/**
 * Error correction Q (recovers ~25% of the symbol: scratches, a curved
 * bottle, ink spread on a tiny print). Exactly Q, never more: an 11-character
 * `SS1:` payload fits version 1 (21 modules) at Q, while H would need
 * version 2 (25 modules) and shrink every module by 16% on the same label.
 */
export const QR_ERROR_CORRECTION = "Q"

/**
 * Encodes `payload` (alphanumeric mode when it fits: uppercase, digits,
 * `:`) at error correction Q.
 *
 * @example encodeQr("SS1:7K3QX9M").size // 21
 */
export function encodeQr(payload: string): QrSymbol {
  const symbol = generate(payload, {
    minCorrectionLevel: correction[QR_ERROR_CORRECTION],
    maxCorrectionLevel: correction[QR_ERROR_CORRECTION],
  })
  return { size: symbol.size, isDark: (x, y) => symbol.get(x, y) }
}

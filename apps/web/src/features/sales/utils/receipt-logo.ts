import type { PixelSize } from "@/lib/print-image"

// How large the company's logo prints at the top of a receipt: inside the
// 90 mm column with room on both sides, and low enough that a square one
// doesn't push a usual sale to a second page.

const BOX_MM = { width: 60, height: 22 }
const MM_PER_INCH = 25.4
const PRINT_DPI = 300
/** A small image isn't stretched past this: it would print blurred. */
const LEAST_DPI = 100

/** Pixels worth embedding: the box at 300 dpi. */
export const RECEIPT_LOGO_PX: PixelSize = {
  width: Math.round((BOX_MM.width / MM_PER_INCH) * PRINT_DPI),
  height: Math.round((BOX_MM.height / MM_PER_INCH) * PRINT_DPI),
}

/**
 * The logo's printed size in millimetres, proportions kept.
 *
 * @example logoSizeMm({ width: 600, height: 200 }) // { width: 60, height: 20 }
 */
export function logoSizeMm(pixels: PixelSize): PixelSize {
  const mmPerPixel = Math.min(
    BOX_MM.width / pixels.width,
    BOX_MM.height / pixels.height,
    MM_PER_INCH / LEAST_DPI
  )
  return {
    width: pixels.width * mmPerPixel,
    height: pixels.height * mmPerPixel,
  }
}

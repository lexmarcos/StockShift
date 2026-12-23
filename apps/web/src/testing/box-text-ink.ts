import type { DotText, TextInk } from "@/components/labels/roll-raster"
import { FONT_EXTENT } from "@/lib/page-drawing"

/**
 * Text as solid boxes, ascent to descent and as wide as measured: what
 * jsdom and Node can paint (no canvas), and more ink next to the QR than
 * real letters, the worst case for its quiet zone. `painted` keeps every
 * line asked for, so tests can read what a label says.
 *
 * @example const ink = new BoxTextInk(); rasterizeLabel(ops, geometry, ink.paint, clip)
 */
export class BoxTextInk {
  readonly painted: DotText[] = []

  readonly paint: TextInk = (texts, size) => {
    const mask = new Uint8Array(size.width * size.height)
    for (const text of texts) {
      this.painted.push(text)
      const { ascent, descent } = FONT_EXTENT[text.font]
      const top = Math.max(0, Math.round(text.y - ascent * text.sizePx))
      const bottom = Math.min(
        size.height,
        Math.round(text.y + descent * text.sizePx)
      )
      const left = Math.max(0, Math.round(text.x))
      const right = Math.min(size.width, Math.round(text.x + text.maxWidth))
      for (let y = top; y < bottom; y += 1)
        mask.fill(1, y * size.width + left, y * size.width + right)
    }
    return mask
  }
}

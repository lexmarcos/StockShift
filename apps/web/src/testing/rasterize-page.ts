import { inkBounds, type DrawnPage, type MmRect } from "@/lib/page-drawing"

// A camera's view of a printed page, for decoding tests: the page's ink
// rendered to greyscale at a chosen resolution, with exact area coverage at
// edges (grey pixels, like a lens), text drawn as solid boxes (more ink next
// to the QR than real letters: the worst case for its quiet zone), and an
// optional blur for focus and ink blots (scratches, dirt) for damage.

export type GreyImage = { width: number; height: number; pixels: Uint8Array }

function coverage(
  rect: MmRect,
  region: MmRect,
  pxPerMm: number,
  ink: Float32Array,
  width: number,
  height: number
): void {
  const left = (rect.x - region.x) * pxPerMm
  const top = (rect.y - region.y) * pxPerMm
  const right = left + rect.width * pxPerMm
  const bottom = top + rect.height * pxPerMm
  for (
    let y = Math.max(0, Math.floor(top));
    y < Math.min(height, Math.ceil(bottom));
    y += 1
  ) {
    const dy = Math.min(bottom, y + 1) - Math.max(top, y)
    for (
      let x = Math.max(0, Math.floor(left));
      x < Math.min(width, Math.ceil(right));
      x += 1
    ) {
      const dx = Math.min(right, x + 1) - Math.max(left, x)
      ink[y * width + x] = (ink[y * width + x] ?? 0) + dx * dy
    }
  }
}

function boxBlur(
  ink: Float32Array,
  width: number,
  height: number
): Float32Array {
  const out = new Float32Array(ink.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      let count = 0
      for (
        let j = Math.max(0, y - 1);
        j <= Math.min(height - 1, y + 1);
        j += 1
      ) {
        for (
          let i = Math.max(0, x - 1);
          i <= Math.min(width - 1, x + 1);
          i += 1
        ) {
          sum += ink[j * width + i] ?? 0
          count += 1
        }
      }
      out[y * width + x] = sum / count
    }
  }
  return out
}

/**
 * `region` of `page` (millimetres) at `pxPerMm`, white paper and black ink.
 *
 * @example rasterizePage(page, { x: 0, y: 0, width: 60, height: 40 }, 6, { blur: true })
 */
export function rasterizePage(
  page: DrawnPage,
  region: MmRect,
  pxPerMm: number,
  options: { blur?: boolean; blots?: MmRect[] } = {}
): GreyImage {
  const width = Math.round(region.width * pxPerMm)
  const height = Math.round(region.height * pxPerMm)
  let ink: Float32Array = new Float32Array(width * height)
  for (const box of page.ops.flatMap(inkBounds))
    coverage(box, region, pxPerMm, ink, width, height)
  for (const box of options.blots ?? [])
    coverage(box, region, pxPerMm, ink, width, height)
  if (options.blur) ink = boxBlur(ink, width, height)
  const pixels = Uint8Array.from(ink, (value) =>
    Math.round(255 * (1 - Math.min(1, value)))
  )
  return { width, height, pixels }
}

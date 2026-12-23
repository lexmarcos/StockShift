import type { PageFont } from "@/lib/page-drawing"

// The PDF's standard fonts as a screen or canvas asks for them. Phones lack
// Helvetica and Courier: text is measured with the PDF fonts' widths and
// each line is stretched or squeezed to that width (SVG `textLength`,
// canvas `fillText`'s maxWidth), so it never runs past its place.

export const PRINT_FONTS: Record<PageFont, { family: string; weight: number }> =
  {
    code: { family: "'Courier New', Courier, monospace", weight: 700 },
    text: { family: "Helvetica, Arial, sans-serif", weight: 400 },
    "text-bold": { family: "Helvetica, Arial, sans-serif", weight: 700 },
  }

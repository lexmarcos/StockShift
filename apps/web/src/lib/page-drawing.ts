import {
  COURIER_WIDTH,
  HELVETICA_BOLD_WIDTHS,
  HELVETICA_WIDTHS,
  WIN_ANSI_CHARACTERS,
} from "@/lib/standard-font-metrics"

// A printable page as plain data, in millimetres from the top-left corner:
// what the PDF writer (`lib/label-pdf.ts`), the on-screen preview and the
// tests' rasterizer all draw. Keeping it library-free lets the preview and
// the tests run without jsPDF.

/** The three PDF standard fonts labels use (no font files to embed). */
export type PageFont = "code" | "text" | "text-bold"

export type MmRect = { x: number; y: number; width: number; height: number }

export type DrawOp =
  /** Black rectangles filled as one path (QR modules): no seams between them. */
  | { kind: "fill"; rects: MmRect[] }
  /** One line of text; `y` is the baseline. Text is already printable. */
  | {
      kind: "text"
      text: string
      x: number
      y: number
      font: PageFont
      sizePt: number
    }
  /** A JPEG (a `data:` URL) filling the rectangle. */
  | ({ kind: "image"; jpeg: string } & MmRect)
  /** A thin grey line (cut marks). */
  | {
      kind: "line"
      x1: number
      y1: number
      x2: number
      y2: number
      widthMm: number
    }

export type DrawnPage = { widthMm: number; heightMm: number; ops: DrawOp[] }

export const MM_PER_PT = 25.4 / 72

/** Ascent and descent of each font, in em: the vertical extent of its ink. */
export const FONT_EXTENT: Record<
  PageFont,
  { ascent: number; descent: number }
> = {
  // Courier-Bold AFM: CapHeight 562, descender -157 (codes are capitals and digits).
  code: { ascent: 0.63, descent: 0.16 },
  // Helvetica AFM: ascender 718, descender -207.
  text: { ascent: 0.72, descent: 0.21 },
  "text-bold": { ascent: 0.72, descent: 0.21 },
}

const CHARACTER_INDEX = new Map(
  Array.from(WIN_ANSI_CHARACTERS).map((character, index) => [character, index])
)

function advance(character: string, font: PageFont): number {
  if (font === "code") return COURIER_WIDTH
  const index = CHARACTER_INDEX.get(character)
  if (index === undefined) {
    throw new Error(
      `no width for ${JSON.stringify(character)}: run the text through printableText() first`
    )
  }
  const widths = font === "text" ? HELVETICA_WIDTHS : HELVETICA_BOLD_WIDTHS
  return widths[index] ?? 0
}

/**
 * Width of a printable line in millimetres.
 *
 * @example textWidthMm("7K3 QX9M", "code", 9) // 8 × 0.6 em × 9 pt ≈ 15.2 mm
 */
export function textWidthMm(
  text: string,
  font: PageFont,
  sizePt: number
): number {
  let hundredths = 0
  for (const character of text) hundredths += advance(character, font)
  return (hundredths / 100) * sizePt * MM_PER_PT
}

/**
 * The text with only characters the standard fonts print: accents survive
 * ("Loção Açaí"), other letters lose theirs, and the rest (emoji, other
 * scripts) is dropped. Whitespace runs become one space.
 *
 * @example printableText("Óleo 🌸 Ekos\u00a0Maracujá") // "Óleo Ekos Maracujá"
 */
export function printableText(text: string): string {
  let kept = ""
  // Soft hyphens are invisible in text but would print as a dash.
  const spaced = text.normalize("NFC").replaceAll("\u00ad", "")
  for (const character of spaced.replaceAll(/\s+/g, " ")) {
    if (CHARACTER_INDEX.has(character)) {
      kept += character
      continue
    }
    const bare = character.normalize("NFD").replaceAll(/\p{M}/gu, "")
    if (Array.from(bare).every((part) => CHARACTER_INDEX.has(part)))
      kept += bare
  }
  return kept.replaceAll(/ {2,}/g, " ").trim()
}

/**
 * Boxes covering everything `op` inks: its rectangles, a text line's
 * ascent-to-descent box, an image whole, a line's stroke. Fit and quiet-zone checks use it.
 *
 * @example inkBounds({ kind: "text", text: "7K3", x: 0, y: 3, font: "code", sizePt: 9 })
 */
export function inkBounds(op: DrawOp): MmRect[] {
  switch (op.kind) {
    case "fill":
      return op.rects
    case "image":
      return [{ x: op.x, y: op.y, width: op.width, height: op.height }]
    case "text": {
      const em = op.sizePt * MM_PER_PT
      const { ascent, descent } = FONT_EXTENT[op.font]
      const width = textWidthMm(op.text, op.font, op.sizePt)
      return [
        {
          x: op.x,
          y: op.y - ascent * em,
          width,
          height: (ascent + descent) * em,
        },
      ]
    }
    default: {
      const half = op.widthMm / 2
      return [
        {
          x: Math.min(op.x1, op.x2) - half,
          y: Math.min(op.y1, op.y2) - half,
          width: Math.abs(op.x2 - op.x1) + op.widthMm,
          height: Math.abs(op.y2 - op.y1) + op.widthMm,
        },
      ]
    }
  }
}

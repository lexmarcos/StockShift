import {
  MM_PER_PT,
  textWidthMm,
  type DrawOp,
  type DrawnPage,
  type MmRect,
  type PageFont,
} from "@/lib/page-drawing"

import { labelsPerPage, type LabelLayout } from "./label-layouts"

// The first sheet as SVG, from the same drawing the PDF is written from
// (units are millimetres), with the sheet's label outlines and the
// positions she skipped shaded, so she sees where printing starts.

const SVG_FONT: Record<PageFont, { family: string; weight: number }> = {
  code: { family: "'Courier New', Courier, monospace", weight: 700 },
  text: { family: "Helvetica, Arial, sans-serif", weight: 400 },
  "text-bold": { family: "Helvetica, Arial, sans-serif", weight: 700 },
}

// Paper and print colours, not theme tokens: the sheet is white in dark mode too.
const PAPER = "#ffffff"
const INK = "#000000"
const OUTLINE = "#c8c8c8"
const USED = "#e4e4e4"
const CUT_LINE = "#969696"

function round(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, "")
}

function rectsPath(rects: readonly MmRect[]): string {
  return rects
    .map(
      (r) =>
        `M${round(r.x)} ${round(r.y)}h${round(r.width)}v${round(r.height)}h${round(-r.width)}z`
    )
    .join("")
}

function PreviewOp({ op }: { op: DrawOp }) {
  switch (op.kind) {
    case "fill":
      return <path d={rectsPath(op.rects)} fill={INK} />
    case "text": {
      const font = SVG_FONT[op.font]
      return (
        <text
          x={round(op.x)}
          y={round(op.y)}
          fontFamily={font.family}
          fontWeight={font.weight}
          fontSize={round(op.sizePt * MM_PER_PT)}
          // Phones may lack these fonts: stretch the fallback to the PDF's width.
          textLength={round(textWidthMm(op.text, op.font, op.sizePt))}
          lengthAdjust="spacingAndGlyphs"
          fill={INK}
        >
          {op.text}
        </text>
      )
    }
    default:
      return (
        <line
          x1={op.x1}
          y1={op.y1}
          x2={op.x2}
          y2={op.y2}
          stroke={CUT_LINE}
          strokeWidth={op.widthMm}
        />
      )
  }
}

/** Every label position of the sheet, shaded when skipped. */
function SheetOutlines({
  layout,
  skip,
}: {
  layout: LabelLayout
  skip: number
}) {
  const { columns, leftMm, topMm, pitchXMm, pitchYMm } = layout.grid
  return Array.from({ length: labelsPerPage(layout) }, (_, position) => (
    <rect
      key={position}
      x={leftMm + (position % columns) * pitchXMm}
      y={topMm + Math.floor(position / columns) * pitchYMm}
      width={layout.label.widthMm}
      height={layout.label.heightMm}
      rx={layout.cutLines ? 0 : 1}
      fill={position < skip ? USED : "none"}
      // Plain paper draws its own cut lines.
      stroke={layout.cutLines ? "none" : OUTLINE}
      strokeWidth={0.2}
    />
  ))
}

/**
 * @example <LabelPreview page={firstPage} layout={layout} skip={3} />
 */
export function LabelPreview(props: {
  page: DrawnPage
  layout: LabelLayout
  skip: number
  description: string
}) {
  const { page, layout } = props
  return (
    <svg
      role="img"
      aria-label={props.description}
      viewBox={`0 0 ${page.widthMm} ${page.heightMm}`}
      className="h-auto max-h-[50dvh] w-full rounded-lg border"
      data-testid="label-preview"
    >
      <rect width={page.widthMm} height={page.heightMm} fill={PAPER} />
      <SheetOutlines layout={layout} skip={props.skip} />
      {page.ops.map((op, index) => (
        // Ops never reorder: the index is their identity.
        <PreviewOp key={index} op={op} />
      ))}
    </svg>
  )
}

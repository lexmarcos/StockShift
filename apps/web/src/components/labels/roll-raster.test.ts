import { describe, expect, it } from "vitest"

import {
  qrPlacement,
  type PrintableLabel,
} from "@/components/labels/label-design"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { rollLabelRenderer } from "@/components/labels/roll-labels"
import {
  isInked,
  rasterizeLabel,
  rollGeometry,
  type LabelBitmap,
} from "@/components/labels/roll-raster"
import { unitQrPayload } from "@/components/labels/unit-code"
import { encodeQr } from "@/lib/qr-code"
import { BoxTextInk } from "@/testing/box-text-ink"

const NIIMBOT = LABEL_LAYOUTS["niimbot-d110-12x40"]

const WORST: PrintableLabel = {
  code: "WWWWWWE",
  productName: "Desodorante Colônia Kaiak Aventura Masculino Edição Limitada",
  variantLabel: "Refil econômico 100 ml",
  lotCode: "LOTE-2201-ABCDEF",
  expiresOn: "2027-12-31",
}

/** Dots a 21-module symbol takes with 4 quiet modules on each side. */
function withQuiet(dotsPerModule: number): number {
  return dotsPerModule * (21 + 2 * 4)
}

/** A font that inks the whole label: only the clip keeps it in place. */
function everywhere(): Uint8Array {
  return new Uint8Array(320 * 96).fill(1)
}

function render(label: PrintableLabel = WORST) {
  const ink = new BoxTextInk()
  const bitmap = rollLabelRenderer(NIIMBOT, 203, encodeQr, ink.paint)(label)
  return { bitmap, ink }
}

/** The symbol's dark modules read back from the bitmap, one dot per module centre. */
function readModules(
  bitmap: LabelBitmap,
  x0: number,
  y0: number,
  dots: number
) {
  const size = 21
  const rows: string[] = []
  for (let row = 0; row < size; row += 1) {
    let line = ""
    for (let column = 0; column < size; column += 1) {
      const x = x0 + column * dots + Math.floor(dots / 2)
      const y = y0 + row * dots + Math.floor(dots / 2)
      line += isInked(bitmap, x, y) ? "#" : "."
    }
    rows.push(line)
  }
  return rows
}

function symbolRows(payload: string): string[] {
  const symbol = encodeQr(payload)
  return Array.from({ length: symbol.size }, (_row, y) =>
    Array.from({ length: symbol.size }, (_column, x) =>
      symbol.isDark(x, y) ? "#" : "."
    ).join("")
  )
}

/** The symbol's top-left dot: the first ink left of the text column. */
function firstInk(bitmap: LabelBitmap): { x: number; y: number } {
  for (let y = 0; y < bitmap.height; y += 1)
    for (let x = 0; x < 90; x += 1) if (isInked(bitmap, x, y)) return { x, y }
  throw new Error("no QR ink left of the text column")
}

describe("Niimbot D110 12 × 40 mm geometry", () => {
  it("is 320 dots along the feed and 96 across the head at 203 dpi", () => {
    expect(rollGeometry(NIIMBOT, 203)).toEqual({
      dpi: 203,
      dotsPerMm: 8,
      width: 320,
      height: 96,
    })
  })

  it("an SS1: code is a 21-module symbol at error correction Q", () => {
    expect(encodeQr(unitQrPayload("7K3QX9M")).size).toBe(21)
  })

  it("uses the largest whole number of dots per module that fits 12 mm with its quiet zone", () => {
    const dots = NIIMBOT.design.moduleMm * 8
    const across = 96
    expect(dots).toBe(3)
    expect(withQuiet(dots)).toBeLessThanOrEqual(across)
    expect(withQuiet(dots + 1)).toBeGreaterThan(across)
  })
})

describe("a Niimbot label's bitmap", () => {
  it("has exactly the label's dots, each 0 or 1", () => {
    const { bitmap } = render()

    expect([bitmap.width, bitmap.height]).toEqual([320, 96])
    expect(bitmap.bits.length).toBe(320 * 96)
    expect(bitmap.bits.every((bit) => bit === 0 || bit === 1)).toBe(true)
  })

  it("draws every module as exactly 3 × 3 dots, from one snapped corner", () => {
    const { bitmap } = render()
    const corner = firstInk(bitmap)

    // The finder's top-left module: 7 modules of ink in its first row.
    expect(corner).toEqual({ x: 16, y: 17 })
    for (let dot = 0; dot < 21; dot += 1)
      expect(isInked(bitmap, corner.x + dot, corner.y)).toBe(true)
    expect(isInked(bitmap, corner.x + 21, corner.y)).toBe(false)
    expect(isInked(bitmap, corner.x, corner.y + 3 * 7 - 1)).toBe(true)
    expect(isInked(bitmap, corner.x, corner.y + 3 * 7)).toBe(false)
    expect(readModules(bitmap, corner.x, corner.y, 3)).toEqual(
      symbolRows("SS1:WWWWWWE")
    )
  })

  it("keeps the 4-module quiet zone inside the label and free of ink", () => {
    const { bitmap } = render()
    const { x, y } = firstInk(bitmap)
    const quiet = 4 * 3
    const side = 21 * 3

    expect(x - quiet).toBeGreaterThanOrEqual(0)
    expect(y - quiet).toBeGreaterThanOrEqual(0)
    expect(y + side + quiet).toBeLessThanOrEqual(96)
    for (let row = y - quiet; row < y + side + quiet; row += 1) {
      for (let column = x - quiet; column < x + side + quiet; column += 1) {
        const insideSymbol =
          row >= y && row < y + side && column >= x && column < x + side
        if (!insideSymbol) expect(isInked(bitmap, column, row)).toBe(false)
      }
    }
  })

  it("prints the code, one product line and the expiry, inside the margin", () => {
    const { bitmap, ink } = render()
    const texts = ink.painted.map((text) => text.text)

    expect(texts[0]).toBe("WWW WWWE")
    expect(texts).toHaveLength(3)
    expect(texts[2]).toMatch(/^Val\. 12\/27/)
    for (const text of ink.painted) {
      expect(text.x + text.maxWidth).toBeLessThanOrEqual(320 - 8)
      expect(text.y).toBeLessThanOrEqual(96 - 8)
    }
    expect(bitmap.bits.slice(0, 320 * 8).every((bit) => bit === 0)).toBe(true)
  })

  it("never lets text ink reach the quiet zone, whatever the font paints", () => {
    const layout = NIIMBOT
    const symbol = encodeQr("SS1:WWWWWWE")
    const placement = qrPlacement(layout.design, layout.label, symbol.size)
    const text = {
      kind: "text",
      text: "X",
      x: 12,
      y: 6,
      font: "code",
      sizePt: 11,
    } as const

    const bitmap = rasterizeLabel(
      [text],
      rollGeometry(layout, 203),
      everywhere,
      placement.textColumn
    )

    const quietRight = Math.round(
      (placement.quietZone.x + placement.quietZone.width) * 8
    )
    for (let row = 0; row < 96; row += 1)
      for (let column = 0; column < quietRight; column += 1)
        expect(isInked(bitmap, column, row)).toBe(false)
  })
})

import { describe, expect, it } from "vitest"

import {
  drawLabel,
  qrPlacement,
  qrRects,
  type PrintableLabel,
} from "@/components/labels/label-design"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { inkBounds, type DrawOp, type MmRect } from "@/lib/page-drawing"
import { encodeQr } from "@/lib/qr-code"

const ALL = Object.values(LABEL_LAYOUTS)

/** As much text as a label can get: long names, expiry and lot. */
const WORST: PrintableLabel = {
  code: "WWWWWWW",
  productName: "Desodorante Colônia Kaiak Aventura Masculino Edição Limitada",
  variantLabel: "Refil econômico 100 ml",
  lotCode: "LOTE-2201-ABCDEF",
  expiresOn: "2027-12-31",
}

const SYMBOL = encodeQr("SS1:WWWWWWW")
const EPSILON = 1e-9

function inside(box: MmRect, outer: MmRect): boolean {
  return (
    box.x >= outer.x - EPSILON &&
    box.y >= outer.y - EPSILON &&
    box.x + box.width <= outer.x + outer.width + EPSILON &&
    box.y + box.height <= outer.y + outer.height + EPSILON
  )
}

function overlaps(a: MmRect, b: MmRect): boolean {
  return (
    a.x < b.x + b.width - EPSILON &&
    b.x < a.x + a.width - EPSILON &&
    a.y < b.y + b.height - EPSILON &&
    b.y < a.y + a.height - EPSILON
  )
}

function texts(ops: DrawOp[], font?: string): string[] {
  return ops.flatMap((op) =>
    op.kind === "text" && (font === undefined || op.font === font)
      ? [op.text]
      : []
  )
}

describe.each(ALL)("$id label", (layout) => {
  const { design, label: size } = layout
  const ops = drawLabel(WORST, design, size, SYMBOL, { x: 0, y: 0 })
  const placement = qrPlacement(design, size, SYMBOL.size)
  const safe: MmRect = {
    x: design.marginMm,
    y: design.marginMm,
    width: size.widthMm - 2 * design.marginMm,
    height: size.heightMm - 2 * design.marginMm,
  }

  it("prints the whole code, grouped, in the code font", () => {
    expect(texts(ops, "code").join(" ")).toBe("WWW WWWW")
  })

  it("still has room for the product and the expiry", () => {
    expect(texts(ops, "text").length).toBeGreaterThanOrEqual(1)
    expect(texts(ops, "text-bold")[0]).toMatch(/^Val\. 12\/27/)
  })

  it("keeps all text and the symbol inside the safe margin", () => {
    const textBoxes = ops.filter((op) => op.kind === "text").flatMap(inkBounds)

    expect(textBoxes.filter((box) => !inside(box, safe))).toEqual([])
    expect(inside(placement.symbol, safe)).toBe(true)
  })

  it("keeps a quiet zone of 4 modules inside the label and free of other ink", () => {
    const quiet = placement.quietZone
    const textBoxes = ops.filter((op) => op.kind === "text").flatMap(inkBounds)

    expect(quiet.x).toBeCloseTo(placement.symbol.x - 4 * design.moduleMm, 9)
    expect(quiet.width).toBeCloseTo((SYMBOL.size + 8) * design.moduleMm, 9)
    expect(
      inside(quiet, {
        x: 0,
        y: 0,
        width: size.widthMm,
        height: size.heightMm,
      })
    ).toBe(true)
    expect(textBoxes.filter((box) => overlaps(box, quiet))).toEqual([])
  })

  it("draws modules of the design's size inside the symbol", () => {
    const fill = ops.find((op) => op.kind === "fill")
    const rects = fill?.kind === "fill" ? fill.rects : []

    expect(rects.length).toBeGreaterThan(0)
    expect(
      rects.every((rect) => Math.abs(rect.height - design.moduleMm) < EPSILON)
    ).toBe(true)
    expect(rects.filter((rect) => !inside(rect, placement.symbol))).toEqual([])
    expect(placement.symbol.width).toBeCloseTo(21 * design.moduleMm, 9)
  })
})

describe("qrRects", () => {
  it("covers exactly the dark modules, one rectangle per run", () => {
    const box = { x: 1, y: 2, width: 21, height: 21 }
    const rects = qrRects(SYMBOL, box)
    const covered = new Set<string>()
    for (const rect of rects) {
      for (let x = rect.x; x < rect.x + rect.width - EPSILON; x += 1)
        covered.add(`${x - 1},${rect.y - 2}`)
    }
    const dark = new Set<string>()
    for (let y = 0; y < SYMBOL.size; y += 1) {
      for (let x = 0; x < SYMBOL.size; x += 1)
        if (SYMBOL.isDark(x, y)) dark.add(`${x},${y}`)
    }

    expect(covered).toEqual(dark)
  })

  it("places the label at its slot", () => {
    const layout = LABEL_LAYOUTS["pimaco-a4249"]
    const at = drawLabel(WORST, layout.design, layout.label, SYMBOL, {
      x: 8,
      y: 13.5,
    })
    const fill = at.find((op) => op.kind === "fill")
    const first = fill?.kind === "fill" ? fill.rects[0] : undefined

    expect(first?.x).toBeCloseTo(
      8 + qrPlacement(layout.design, layout.label).symbol.x,
      9
    )
    expect(first?.y).toBeCloseTo(
      13.5 + qrPlacement(layout.design, layout.label).symbol.y,
      9
    )
  })
})

describe("short content", () => {
  it("prints only the code and product when there is no expiry or lot", () => {
    const layout = LABEL_LAYOUTS["pimaco-a4251"]
    const ops = drawLabel(
      { code: "7K3QX9A", productName: "Malbec" },
      layout.design,
      layout.label,
      SYMBOL,
      { x: 0, y: 0 }
    )

    expect(texts(ops)).toEqual(["7K3 QX9A", "Malbec"])
  })
})

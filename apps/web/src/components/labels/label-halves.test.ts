import { describe, expect, it } from "vitest"

import type { PrintableLabel } from "@/components/labels/label-design"
import {
  cutGuide,
  drawPair,
  halfPlacement,
  hasHalves,
  type HalfSide,
  type HalvesLayout,
} from "@/components/labels/label-halves"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { shortExpiryText } from "@/components/labels/label-text"
import { rollPairRenderer } from "@/components/labels/roll-labels"
import { isInked, type LabelBitmap } from "@/components/labels/roll-raster"
import { unitQrPayload } from "@/components/labels/unit-code"
import { inkBounds, type DrawOp, type MmRect } from "@/lib/page-drawing"
import { encodeQr } from "@/lib/qr-code"
import { BoxTextInk } from "@/testing/box-text-ink"

const NIIMBOT = LABEL_LAYOUTS["niimbot-d110-12x40"]
if (!hasHalves(NIIMBOT)) throw new Error("the Niimbot roll lost its halves")
const LAYOUT: HalvesLayout = NIIMBOT

const EPSILON = 1e-9
const CUT_MM = 20

/** Widest code (Courier is monospaced: any code is as wide) and an expiry. */
const LEFT: PrintableLabel = {
  code: "9WEN5C2",
  productName: "Desodorante Colônia Kaiak Aventura Masculino",
  variantLabel: "Refil 100 ml",
  lotCode: "LOTE-2201-ABCDEF",
  expiresOn: "2027-12-31",
}
const RIGHT: PrintableLabel = { ...LEFT, code: "B6MXKD3" }

const symbolOf = (code: string) => encodeQr(unitQrPayload(code))

function placement(side: HalfSide) {
  return halfPlacement(LAYOUT.design, LAYOUT.halves, LAYOUT.label, side)
}

function overlaps(a: MmRect, b: MmRect): boolean {
  return (
    a.x < b.x + b.width - EPSILON &&
    b.x < a.x + a.width - EPSILON &&
    a.y < b.y + b.height - EPSILON &&
    b.y < a.y + a.height - EPSILON
  )
}

function inside(box: MmRect, outer: MmRect): boolean {
  return (
    box.x >= outer.x - EPSILON &&
    box.y >= outer.y - EPSILON &&
    box.x + box.width <= outer.x + outer.width + EPSILON &&
    box.y + box.height <= outer.y + outer.height + EPSILON
  )
}

type TextOp = Extract<DrawOp, { kind: "text" }>

function textOps(ops: readonly DrawOp[]): TextOp[] {
  return ops.filter((op): op is TextOp => op.kind === "text")
}

const OPS = drawPair({ left: LEFT, right: RIGHT }, LAYOUT, symbolOf)

describe("where each half goes on the 40 × 12 mm label", () => {
  it("keeps today's QR 2 mm from each outer edge, its quiet zone on the label", () => {
    const left = placement("left")
    const right = placement("right")

    expect(left.symbol.x).toBeCloseTo(2, 9)
    expect(left.symbol.width).toBeCloseTo(7.875, 9)
    expect(right.symbol.x + right.symbol.width).toBeCloseTo(38, 9)
    expect([left.quietZone.x, left.quietZone.x + left.quietZone.width]).toEqual(
      [0.5, 11.375]
    )
    expect([
      right.quietZone.x,
      right.quietZone.x + right.quietZone.width,
    ]).toEqual([28.625, 39.5])
  })

  it("gives each text column 7.625 mm (61 dots) up to 1 mm from the cut", () => {
    const left = placement("left").textColumn
    const right = placement("right").textColumn

    expect([left.x, left.x + left.width]).toEqual([11.375, 19])
    expect([right.x, right.x + right.width]).toEqual([21, 28.625])
    expect(left.width * 8).toBeCloseTo(61, 9)
  })

  it("keeps both quiet zones at least 8 mm from the cut guide", () => {
    const guide = cutGuide(LAYOUT).flatMap(inkBounds)
    const guideLeft = Math.min(...guide.map((rect) => rect.x))
    const guideRight = Math.max(...guide.map((rect) => rect.x + rect.width))
    const left = placement("left").quietZone
    const right = placement("right").quietZone

    expect(guideLeft - (left.x + left.width)).toBeGreaterThanOrEqual(8)
    expect(right.x - guideRight).toBeGreaterThanOrEqual(8)
  })
})

describe("a label of two halves", () => {
  it("puts no ink in either quiet zone but its own QR's modules", () => {
    for (const side of ["left", "right"] as const) {
      const { quietZone, symbol } = placement(side)
      const intruders = OPS.flatMap(inkBounds).filter(
        (box) => overlaps(box, quietZone) && !inside(box, symbol)
      )

      expect(intruders).toEqual([])
    }
  })

  it("keeps every text 1 mm or more from the cut and inside its own half", () => {
    for (const op of textOps(OPS)) {
      const [box] = inkBounds(op)
      if (!box) throw new Error(`no ink box for ${op.text}`)
      const side: HalfSide = box.x < CUT_MM ? "left" : "right"

      expect(inside(box, placement(side).textColumn), op.text).toBe(true)
      const fromCut =
        side === "left" ? CUT_MM - (box.x + box.width) : box.x - CUT_MM
      expect(fromCut, op.text).toBeGreaterThanOrEqual(1 - EPSILON)
    }
  })

  it("prints the code on two lines in 9 pt Courier, then the whole MM/AA expiry", () => {
    const left = textOps(OPS).filter((op) => op.x < CUT_MM)

    expect(left.map((op) => [op.text, op.font, op.sizePt])).toEqual([
      ["9WE", "code", 9],
      ["N5C2", "code", 9],
      ["12/27", "text-bold", 7],
    ])
    expect(textOps(OPS).map((op) => op.text)).toEqual([
      "9WE",
      "N5C2",
      "12/27",
      "B6M",
      "XKD3",
      "12/27",
    ])
  })

  it("prints no product, no lot and no “Val.” on a half", () => {
    const words = textOps(OPS).map((op) => op.text)

    expect(words.filter((text) => /Kaiak|Lote|LOTE|Val\./.test(text))).toEqual(
      []
    )
  })

  it("prints just the code for a unit without expiry", () => {
    const ops = drawPair(
      { left: { code: "7K3QX9M", productName: "Sabonete" }, right: null },
      LAYOUT,
      symbolOf
    )

    expect(textOps(ops).map((op) => op.text)).toEqual(["7K3", "QX9M"])
  })

  it("leaves a blank right half blank, cut guide included", () => {
    const ops = drawPair({ left: LEFT, right: null }, LAYOUT, symbolOf)
    const right = ops.flatMap(inkBounds).filter((box) => box.x >= CUT_MM + 0.5)

    expect(right).toEqual([])
    expect(ops.at(-1)).toEqual(cutGuide(LAYOUT)[0])
  })
})

describe("the cut guide", () => {
  it("is a dashed line at 20 mm, 0.25 mm wide, 0.5 mm on and 0.5 mm off, full height", () => {
    const [guide] = cutGuide(LAYOUT)
    const rects = guide?.kind === "fill" ? guide.rects : []

    expect(rects).toHaveLength(12)
    rects.forEach((rect, index) => {
      expect(rect.x).toBeCloseTo(19.875, 9)
      expect(rect.width).toBeCloseTo(0.25, 9)
      expect(rect.y).toBeCloseTo(index, 9)
      expect(rect.height).toBeCloseTo(0.5, 9)
    })
  })
})

/** A font that inks the whole label: only the clip keeps it in place. */
function everywhere(): Uint8Array {
  return new Uint8Array(320 * 96).fill(1)
}

/** The columns from..to-1 that hold any ink. */
function inkedIn(bitmap: LabelBitmap, from: number, to: number): number[] {
  const columns: number[] = []
  for (let x = from; x < to; x += 1) {
    for (let y = 0; y < bitmap.height; y += 1) {
      if (isInked(bitmap, x, y)) {
        columns.push(x)
        break
      }
    }
  }
  return columns
}

describe("the printed bitmap (203 dpi)", () => {
  const pair = { left: LEFT, right: RIGHT }

  it("keeps the quiet zones' dots white even when the font overflows", () => {
    const bitmap = rollPairRenderer(LAYOUT, 203, encodeQr, everywhere)(pair)
    const ink = (x0: number, x1: number, y0: number, y1: number) => {
      let dots = 0
      for (let y = y0; y < y1; y += 1)
        for (let x = x0; x < x1; x += 1) if (isInked(bitmap, x, y)) dots += 1
      return dots
    }

    // Left quiet zone 4..91 around the symbol 16..79; right 229..316 around 241..304.
    expect(ink(4, 16, 0, 96) + ink(79, 91, 0, 96)).toBe(0)
    expect(ink(229, 241, 0, 96) + ink(304, 316, 0, 96)).toBe(0)
    expect(ink(16, 79, 0, 16) + ink(16, 79, 80, 96)).toBe(0)
  })

  it("inks text only inside the two text columns, never near the cut", () => {
    const bitmap = rollPairRenderer(LAYOUT, 203, encodeQr, everywhere)(pair)

    // Columns 152..167 are the 1 mm each side of the cut: only the guide (159, 160).
    expect(inkedIn(bitmap, 152, 168)).toEqual([159, 160])
  })

  it("draws the guide as 2-dot dashes, 4 dots on and 4 off", () => {
    const bitmap = rollPairRenderer(
      LAYOUT,
      203,
      encodeQr,
      new BoxTextInk().paint
    )({ left: LEFT, right: null })
    const column = Array.from({ length: 96 }, (_, y) =>
      isInked(bitmap, 159, y) ? "#" : "."
    ).join("")

    expect(column).toBe("####....".repeat(12))
    expect(inkedIn(bitmap, 161, 320)).toEqual([])
  })

  it("snaps both symbols to 3-dot modules from 2 mm off each edge", () => {
    const bitmap = rollPairRenderer(
      LAYOUT,
      203,
      encodeQr,
      new BoxTextInk().paint
    )(pair)
    // The finder pattern's top-left corner, its 7 modules = 21 dots dark.
    const row = (x0: number, y: number) =>
      Array.from({ length: 22 }, (_, i) =>
        isInked(bitmap, x0 + i, y) ? "#" : "."
      ).join("")

    expect(inkedIn(bitmap, 0, 16)).toEqual([])
    expect(row(16, 17)).toBe(`${"#".repeat(21)}.`)
    expect(row(241, 17)).toBe(`${"#".repeat(21)}.`)
  })
})

describe("shortExpiryText", () => {
  it("prints the month and two-digit year, nothing else", () => {
    expect(shortExpiryText("2027-03-31")).toBe("03/27")
    expect(shortExpiryText("2100-12-31")).toBe("12/00")
  })

  it("refuses what isn't a date instead of printing it", () => {
    expect(() => shortExpiryText("31/03/2027")).toThrow(/not a YYYY-MM-DD/)
  })
})

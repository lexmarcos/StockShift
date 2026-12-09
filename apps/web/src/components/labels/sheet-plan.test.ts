import { describe, expect, it } from "vitest"

import {
  qrPlacement,
  type PrintableLabel,
} from "@/components/labels/label-design"
import {
  LABEL_LAYOUTS,
  labelSlots,
  type LabelLayout,
} from "@/components/labels/label-layouts"
import {
  cutLines,
  firstSheetOnly,
  labelCount,
  planSheets,
  withCopies,
} from "@/components/labels/sheet-plan"
import { withCheckCharacter } from "@/components/labels/unit-code"
import { inkBounds, type DrawnPage, type MmRect } from "@/lib/page-drawing"
import { encodeQr } from "@/lib/qr-code"

const ALPHABET = "23456789ABCDEFXHJKMNP9RSTUVWKYZ"

function labels(count: number): PrintableLabel[] {
  return Array.from({ length: count }, (_, i) => ({
    code: withCheckCharacter(
      `AAA${ALPHABET[Math.floor(i / 31) % 31]}${ALPHABET[i % 31]}2`
    ),
    productName: "Loção Hidratante Tododia Algodão",
    variantLabel: "400 ml",
    expiresOn: "2027-03-31",
    lotCode: "L22",
  }))
}

function codesOn(page: DrawnPage | undefined): string[] {
  const lines = (page?.ops ?? []).flatMap((op) =>
    op.kind === "text" && op.font === "code" ? [op.text] : []
  )
  return lines
}

describe("withCopies", () => {
  it("keeps each unit's copies together", () => {
    const [a, b] = labels(2)

    expect(withCopies([a, b], 2).map((label) => label.code)).toEqual([
      a.code,
      a.code,
      b.code,
      b.code,
    ])
    expect(labelCount({ labels: [a, b], copies: 3 })).toBe(6)
  })

  it.each([0, 1.5])("refuses %s copies", (copies) => {
    expect(() => withCopies(labels(1), copies)).toThrow(
      /not a whole number of at least 1/
    )
  })
})

describe("planSheets", () => {
  const layout = LABEL_LAYOUTS["pimaco-a4249"]

  it("fills the first sheet after the skipped positions, then the next", () => {
    const pages = planSheets(
      { labels: labels(130), layout, skip: 3, copies: 1 },
      encodeQr
    )

    expect(pages).toHaveLength(2)
    expect(pages.map((page) => [page.widthMm, page.heightMm])).toEqual([
      [210, 297],
      [210, 297],
    ])
    // Two code lines per label on A4249.
    expect(codesOn(pages[0])).toHaveLength(123 * 2)
    expect(codesOn(pages[1])).toHaveLength(7 * 2)
  })

  it("prints every copy", () => {
    const pages = planSheets(
      { labels: labels(5), layout, skip: 0, copies: 3 },
      encodeQr
    )

    expect(codesOn(pages[0])).toHaveLength(15 * 2)
  })

  it("encodes each code once however many copies", () => {
    let calls = 0
    planSheets({ labels: labels(4), layout, skip: 0, copies: 5 }, (payload) => {
      calls += 1
      return encodeQr(payload)
    })

    expect(calls).toBe(4)
  })

  it("puts the QR payload SS1:<code> in each symbol", () => {
    const payloads: string[] = []
    planSheets({ labels: labels(2), layout, skip: 0, copies: 1 }, (payload) => {
      payloads.push(payload)
      return encodeQr(payload)
    })

    expect(payloads).toEqual(labels(2).map((label) => `SS1:${label.code}`))
  })

  it("refuses a code that can't be one", () => {
    const bad = [{ code: "7K3QX9A", productName: "x" }]

    expect(() =>
      planSheets({ labels: bad, layout, skip: 0, copies: 1 }, encodeQr)
    ).toThrow(
      /"7K3QX9A" is not 7 characters of .* with a valid check character/
    )
  })

  it("plans no page for no labels", () => {
    expect(
      planSheets({ labels: [], layout, skip: 0, copies: 1 }, encodeQr)
    ).toEqual([])
  })
})

describe("firstSheetOnly", () => {
  it("keeps the labels that land on the first sheet, copies expanded", () => {
    const layout = LABEL_LAYOUTS["pimaco-a4251"]
    const first = firstSheetOnly({
      labels: labels(40),
      layout,
      skip: 60,
      copies: 2,
    })

    expect(first.labels).toHaveLength(5)
    expect(first.copies).toBe(1)
    expect(planSheets(first, encodeQr)).toHaveLength(1)
  })
})

describe("cut lines", () => {
  it("frame every label of the plain-paper sheet", () => {
    const layout = LABEL_LAYOUTS["plain-a4-cut"]
    const lines = cutLines(layout)
    const vertical = lines.flatMap((op) =>
      op.kind === "line" && op.x1 === op.x2 ? [op.x1] : []
    )
    const horizontal = lines.flatMap((op) =>
      op.kind === "line" && op.y1 === op.y2 ? [op.y1] : []
    )

    expect(vertical).toEqual([15, 45, 75, 105, 135, 165, 195])
    expect(horizontal).toHaveLength(layout.grid.rows + 1)
    expect(horizontal[0]).toBe(13.5)
    expect(horizontal.at(-1)).toBeCloseTo(283.5, 9)
  })

  it("are never drawn on adhesive sheets", () => {
    expect(cutLines(LABEL_LAYOUTS["pimaco-a4249"])).toEqual([])
    expect(cutLines(LABEL_LAYOUTS["pimaco-a4251"])).toEqual([])
  })
})

function quietZones(layout: LabelLayout, count: number): MmRect[] {
  const placement = qrPlacement(layout.design, layout.label)
  return labelSlots(layout, count, 0).map((slot) => ({
    ...placement.quietZone,
    x: placement.quietZone.x + slot.xMm,
    y: placement.quietZone.y + slot.yMm,
  }))
}

function intrudes(box: MmRect, zone: MmRect): boolean {
  const e = 1e-9
  return (
    box.x < zone.x + zone.width - e &&
    zone.x < box.x + box.width - e &&
    box.y < zone.y + zone.height - e &&
    zone.y < box.y + box.height - e
  )
}

describe.each(Object.values(LABEL_LAYOUTS))("$id full sheet", (layout) => {
  it("keeps every QR's quiet zone free of all other ink, cut lines and neighbours included", () => {
    const count = layout.grid.columns * layout.grid.rows
    const [page] = planSheets(
      { labels: labels(count), layout, skip: 0, copies: 1 },
      encodeQr
    )
    const zones = quietZones(layout, count)
    const foreign = (page?.ops ?? [])
      .filter((op) => op.kind !== "fill")
      .flatMap(inkBounds)
    const symbols = (page?.ops ?? []).flatMap((op) =>
      op.kind === "fill" ? [op.rects] : []
    )

    expect(
      foreign.filter((box) => zones.some((zone) => intrudes(box, zone)))
    ).toEqual([])
    for (const [index, zone] of zones.entries()) {
      const others = symbols.filter((_, j) => j !== index).flat()
      expect(others.filter((rect) => intrudes(rect, zone))).toEqual([])
    }
  })
})

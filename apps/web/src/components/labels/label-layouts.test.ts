import { describe, expect, it } from "vitest"

import {
  DEFAULT_LABEL_LAYOUT_ID,
  LABEL_LAYOUTS,
  labelSlots,
  labelsPerPage,
  maxSkip,
  offeredLayouts,
  pageCount,
  type LabelLayout,
} from "@/components/labels/label-layouts"
import { seededIntegers } from "@/testing/seeded-random"

const ALL = Object.values(LABEL_LAYOUTS)
const A4249 = LABEL_LAYOUTS["pimaco-a4249"]
const A4251 = LABEL_LAYOUTS["pimaco-a4251"]
const CUT = LABEL_LAYOUTS["plain-a4-cut"]
const THERMAL = LABEL_LAYOUTS["thermal-40x25"]

function gridEdges(layout: LabelLayout) {
  const { columns, rows, leftMm, topMm, pitchXMm, pitchYMm } = layout.grid
  return {
    right:
      layout.page.widthMm -
      (leftMm + (columns - 1) * pitchXMm + layout.label.widthMm),
    bottom:
      layout.page.heightMm -
      (topMm + (rows - 1) * pitchYMm + layout.label.heightMm),
  }
}

describe("Pimaco sheets (Pimaco's own Word parameters)", () => {
  it.each([
    [A4249, { columns: 7, rows: 18, perSheet: 126, label: [26, 15] }],
    [A4251, { columns: 5, rows: 13, perSheet: 65, label: [38.2, 21.2] }],
  ])("%# has the sheet's grid and label size", (layout, sheet) => {
    expect(layout.grid.columns).toBe(sheet.columns)
    expect(layout.grid.rows).toBe(sheet.rows)
    expect(labelsPerPage(layout)).toBe(sheet.perSheet)
    expect([layout.label.widthMm, layout.label.heightMm]).toEqual(sheet.label)
  })

  // A wrong margin or pitch breaks this symmetry: the real sheets have equal
  // margins left/right and top/bottom.
  it.each([A4249, A4251])("$id fills A4 with mirrored margins", (layout) => {
    const { right, bottom } = gridEdges(layout)

    expect(right).toBeCloseTo(layout.grid.leftMm, 6)
    expect(bottom).toBeCloseTo(layout.grid.topMm, 6)
  })

  it("puts A4249's corners where the sheet has them (mm)", () => {
    const slots = labelSlots(A4249, 126, 0)

    expect(slots[0]).toMatchObject({ xMm: 8, yMm: 13.5 })
    expect(slots[6]).toMatchObject({ xMm: 176, yMm: 13.5 })
    expect(slots[7]).toMatchObject({ xMm: 8, yMm: 28.5 })
    expect(slots[125]).toMatchObject({ xMm: 176, yMm: 268.5 })
  })

  it("puts A4251's corners where the sheet has them (mm)", () => {
    const slots = labelSlots(A4251, 65, 0)

    expect(slots[0]).toMatchObject({ xMm: 4.5, yMm: 10.7 })
    expect(slots[4]?.xMm).toBeCloseTo(167.3, 9)
    expect(slots[64]?.xMm).toBeCloseTo(167.3, 9)
    expect(slots[64]?.yMm).toBeCloseTo(265.1, 9)
  })
})

describe("plain A4 to cut", () => {
  it("keeps the grid centred and 10 mm or more from every edge", () => {
    const { right, bottom } = gridEdges(CUT)

    expect(right).toBeCloseTo(CUT.grid.leftMm, 6)
    expect(bottom).toBeCloseTo(CUT.grid.topMm, 6)
    expect(Math.min(right, bottom)).toBeGreaterThanOrEqual(10)
  })

  it("has no gaps between labels (one cut separates two)", () => {
    expect(CUT.grid.pitchXMm).toBe(CUT.label.widthMm)
    expect(CUT.grid.pitchYMm).toBe(CUT.label.heightMm)
    expect(CUT.cutLines).toBe(true)
  })
})

describe("thermal roll", () => {
  it("is one label per 40 × 25 mm page, not offered yet", () => {
    expect(THERMAL.page).toEqual({ widthMm: 40, heightMm: 25 })
    expect(labelsPerPage(THERMAL)).toBe(1)
    expect(pageCount(THERMAL, 3, 0)).toBe(3)
    expect(offeredLayouts()).not.toContain(THERMAL)
  })

  it("prints whole 203 dpi dots per QR module", () => {
    const dots = THERMAL.design.moduleMm * (203 / 25.4)

    expect(Math.abs(dots - Math.round(dots))).toBeLessThan(0.02)
  })
})

describe("labelSlots", () => {
  it("starts after the skipped positions and continues on the next sheet", () => {
    const slots = labelSlots(A4251, 3, 63)

    expect(slots.map((slot) => [slot.page, slot.position])).toEqual([
      [0, 63],
      [0, 64],
      [1, 0],
    ])
    expect(slots[2]).toMatchObject({ xMm: 4.5, yMm: 10.7 })
  })

  it("moves the first label by the skipped positions", () => {
    const [first] = labelSlots(A4249, 1, 9)

    expect(first).toMatchObject({
      page: 0,
      position: 9,
      xMm: 8 + 2 * 28,
      yMm: 28.5,
    })
  })

  it.each([-1, 1.5, 126])("refuses to skip %s positions on A4249", (skip) => {
    expect(() => labelSlots(A4249, 1, skip)).toThrow(
      /expected an integer from 0 to 125/
    )
  })

  it("offers the default sheet", () => {
    expect(offeredLayouts().map((layout) => layout.id)).toContain(
      DEFAULT_LABEL_LAYOUT_ID
    )
  })
})

describe("labelSlots, any count and skip (seeded)", () => {
  const counts = seededIntegers(400, 25, 11)
  const skips = seededIntegers(1000, 25, 12)

  it.each(
    ALL.flatMap((layout) =>
      counts.map(
        (count, i) =>
          [layout.id, count, (skips[i] ?? 0) % labelsPerPage(layout)] as const
      )
    )
  )(
    "%s: %i labels after skipping %i stay on their pages, unique and in order",
    (id, count, skip) => {
      const layout = LABEL_LAYOUTS[id]
      const slots = labelSlots(layout, count, skip)
      const pages = pageCount(layout, count, skip)

      expect(slots).toHaveLength(count)
      expect(new Set(slots.map((s) => `${s.page}:${s.position}`)).size).toBe(
        count
      )
      for (const [index, slot] of slots.entries()) {
        expect(slot.page * labelsPerPage(layout) + slot.position).toBe(
          skip + index
        )
        expect(slot.page).toBeLessThan(pages)
        expect(slot.xMm).toBeGreaterThanOrEqual(0)
        expect(slot.yMm).toBeGreaterThanOrEqual(0)
        expect(slot.xMm + layout.label.widthMm).toBeLessThanOrEqual(
          layout.page.widthMm + 1e-9
        )
        expect(slot.yMm + layout.label.heightMm).toBeLessThanOrEqual(
          layout.page.heightMm + 1e-9
        )
      }
      expect(pages).toBe(count === 0 ? 0 : (slots.at(-1)?.page ?? 0) + 1)
    }
  )

  it.each(ALL)("$id: labels on a page never overlap", (layout) => {
    const slots = labelSlots(layout, labelsPerPage(layout), 0)
    const overlapping = slots.filter((a, i) =>
      slots.some(
        (b, j) =>
          i < j &&
          a.xMm < b.xMm + layout.label.widthMm - 1e-9 &&
          b.xMm < a.xMm + layout.label.widthMm - 1e-9 &&
          a.yMm < b.yMm + layout.label.heightMm - 1e-9 &&
          b.yMm < a.yMm + layout.label.heightMm - 1e-9
      )
    )

    expect(overlapping).toEqual([])
    expect(maxSkip(layout)).toBe(labelsPerPage(layout) - 1)
  })
})

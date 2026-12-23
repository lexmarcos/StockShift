import { describe, expect, it } from "vitest"

import { calibrationBitmap } from "@/components/labels/calibration-label"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { isInked } from "@/components/labels/roll-raster"
import { BoxTextInk } from "@/testing/box-text-ink"
import { USERS_D110M } from "@/testing/fake-label-printer"

const NIIMBOT = LABEL_LAYOUTS["niimbot-d110-12x40"]

function testLabel() {
  const ink = new BoxTextInk()
  return { bitmap: calibrationBitmap(NIIMBOT, USERS_D110M, ink.paint), ink }
}

describe("the calibration label", () => {
  it("is the roll's 320 × 96 dots", () => {
    const { bitmap } = testLabel()

    expect([bitmap.width, bitmap.height]).toEqual([320, 96])
  })

  it("ticks every millimetre (8 dots) from the leading edge, one dot wide", () => {
    const { bitmap } = testLabel()
    // Row 5: every tick (the shortest is 6 dots), nothing else yet.
    const row = Array.from({ length: 320 }, (_, x) => isInked(bitmap, x, 5))
    const inked = row.flatMap((dark, x) => (dark ? [x] : []))

    expect(inked).toEqual([
      ...Array.from({ length: 40 }, (_, mm) => mm * 8),
      319,
    ])
  })

  it("ticks every millimetre across the head from the top edge", () => {
    const { bitmap } = testLabel()
    // Column 2: every tick (the shortest is 3 dots), nothing else.
    const column = Array.from({ length: 96 }, (_, y) => isInked(bitmap, 2, y))

    expect(column.flatMap((dark, y) => (dark ? [y] : []))).toEqual([
      ...Array.from({ length: 12 }, (_, mm) => mm * 8),
      95,
    ])
  })

  it("frames the label 1 mm (8 dots) in", () => {
    const { bitmap } = testLabel()

    for (let x = 8; x < 312; x += 1) {
      expect(isInked(bitmap, x, 8)).toBe(true)
      expect(isInked(bitmap, x, 87)).toBe(true)
    }
    for (let y = 8; y < 88; y += 1) {
      expect(isInked(bitmap, 8, y)).toBe(true)
      expect(isInked(bitmap, 311, y)).toBe(true)
    }
    expect(isInked(bitmap, 164, 7)).toBe(false)
    expect(isInked(bitmap, 164, 88)).toBe(false)
  })

  it("points its arrow at the edge that feeds out first (the bitmap's left)", () => {
    const { bitmap } = testLabel()

    expect(isInked(bitmap, 24, 48)).toBe(true)
    expect(isInked(bitmap, 23, 48)).toBe(false)
    expect(isInked(bitmap, 24, 47)).toBe(false)
    expect(isInked(bitmap, 35, 37)).toBe(true)
    expect(isInked(bitmap, 35, 59)).toBe(true)
  })

  it("names what the printer reported, inside the frame", () => {
    const { ink } = testLabel()

    expect(ink.painted.map((text) => text.text)).toContain("Firmware 4.31")
    for (const text of ink.painted) {
      expect(text.x + text.maxWidth).toBeLessThan(311)
      expect(text.y).toBeLessThan(87)
    }
  })
})

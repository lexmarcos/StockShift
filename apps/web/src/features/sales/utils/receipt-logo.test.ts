import { describe, expect, it } from "vitest"

import { logoSizeMm, RECEIPT_LOGO_PX } from "./receipt-logo"

describe("logoSizeMm", () => {
  it("fills the box on its longest side, proportions kept", () => {
    expect(logoSizeMm({ width: 600, height: 200 })).toEqual({
      width: 60,
      height: 20,
    })
    const square = logoSizeMm({ width: 260, height: 260 })
    expect(square.width).toBeCloseTo(22, 5)
    expect(square.height).toBeCloseTo(22, 5)
  })

  it("leaves a small image small, so it doesn't print blurred", () => {
    const size = logoSizeMm({ width: 100, height: 50 })

    expect(size.width).toBeCloseTo(25.4, 5)
    expect(size.height).toBeCloseTo(12.7, 5)
  })
})

describe("RECEIPT_LOGO_PX", () => {
  it("is the box at 300 dpi", () => {
    expect(RECEIPT_LOGO_PX).toEqual({ width: 709, height: 260 })
  })
})

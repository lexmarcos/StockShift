import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { StockShiftLogo, StockShiftMark } from "./stockshift-logo"

describe("StockShiftLogo", () => {
  it("reads as the product name; the mark is decorative", () => {
    render(<StockShiftLogo />)

    expect(screen.getByText("StockShift")).toBeVisible()
    expect(document.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  })

  it("draws the mark in the surrounding text color", () => {
    const { container } = render(<StockShiftMark className="size-6" />)

    const shapes = container.querySelectorAll("rect")
    expect(shapes).toHaveLength(2)
    expect(shapes[0]).toHaveAttribute("fill", "currentColor")
    expect(shapes[1]).toHaveAttribute("stroke", "currentColor")
  })
})

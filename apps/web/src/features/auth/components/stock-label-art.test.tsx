import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { StockLabelArt } from "./stock-label-art"

describe("StockLabelArt", () => {
  it("hides the decorative label from screen readers and keeps the caption", () => {
    const { container } = render(<StockLabelArt />)

    expect(container.querySelector("[aria-hidden]")).toHaveTextContent(
      "Sabonete de aveia 90 g"
    )
    expect(
      screen.getByText("Cada lote com sua validade, em cada depósito.")
    ).toBeVisible()
  })

  it("draws one bar for every other width of the code", () => {
    const { container } = render(<StockLabelArt />)

    const bars = container.querySelectorAll("svg rect")
    expect(bars).toHaveLength(22)
    expect(container.querySelector("svg")).toHaveAttribute(
      "viewBox",
      "0 0 69 24"
    )
  })
})

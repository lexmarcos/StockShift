// Icon-only buttons must carry a name for screen readers. The rule lives in
// Button's props type; this file fails `tsc -b` if the rule disappears.
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Button } from "./button"

describe("Button labels", () => {
  it("names icon buttons through aria-label", () => {
    render(<Button size="icon" aria-label="Fechar" />)

    expect(screen.getByRole("button", { name: "Fechar" })).toBeDefined()
  })

  it("rejects an icon button without aria-label at compile time", () => {
    // @ts-expect-error size="icon" requires aria-label
    const unlabeled = <Button size="icon" />

    expect(unlabeled).toBeDefined()
  })

  it("lets text buttons skip aria-label", () => {
    render(<Button>Salvar</Button>)

    expect(screen.getByRole("button", { name: "Salvar" })).toBeDefined()
  })
})

// Icon-only buttons inside fields must carry a name for screen readers, like
// Button itself. The rule lives in the props types; this file fails `tsc -b`
// if it disappears.
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { InputGroupButton } from "./input-group"
import { Label } from "./label"

describe("InputGroupButton labels", () => {
  it("names icon buttons through aria-label", () => {
    render(<InputGroupButton size="icon-sm" aria-label="Mostrar senha" />)

    expect(screen.getByRole("button", { name: "Mostrar senha" })).toBeVisible()
  })

  it("rejects an icon button without aria-label at compile time", () => {
    // @ts-expect-error size="icon-sm" requires aria-label
    const unlabeled = <InputGroupButton size="icon-sm" />

    expect(unlabeled).toBeDefined()
  })
})

describe("Label", () => {
  it("is tied to its control, so tapping it focuses the field", () => {
    render(
      <>
        <Label htmlFor="email">E-mail</Label>
        <input id="email" />
      </>
    )

    expect(screen.getByLabelText("E-mail")).toHaveAttribute("id", "email")
  })

  it("rejects a label without htmlFor at compile time", () => {
    // @ts-expect-error htmlFor is required
    const orphan = <Label>E-mail</Label>

    expect(orphan).toBeDefined()
  })
})

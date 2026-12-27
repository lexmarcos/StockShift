import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { installDevice } from "@/testing/render-app"

// jsdom has no layout: the classes that size it are what can be checked.
describe("a select on a touch screen", () => {
  it("is 44px tall itself, in a wrapper no taller, so all of it opens and the arrow is centred", () => {
    installDevice("phone")
    render(
      <ResponsiveSelect
        aria-label="Loja"
        placeholder="Escolha"
        options={[{ value: "a", label: "Centro" }]}
        value="a"
        onValueChange={() => {}}
      />
    )

    const select = screen.getByRole("combobox", { name: "Loja" })
    expect(select).toHaveClass("pointer-coarse:min-h-11")
    expect(select.parentElement?.className).not.toMatch(/(^|[\s:])(min-)?h-/)
  })
})

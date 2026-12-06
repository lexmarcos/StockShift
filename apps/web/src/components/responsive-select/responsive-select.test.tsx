import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { COARSE_POINTER_QUERY } from "@/hooks/use-device-traits"
import { FakeMediaQueries } from "@/testing/fake-media-queries"

const WAREHOUSES = [
  { value: "w-centro", label: "Centro" },
  { value: "w-norte", label: "Norte" },
]

function renderSelect(onValueChange = vi.fn()) {
  render(
    <ResponsiveSelect
      aria-label="Depósito"
      placeholder="Selecione o depósito"
      options={WAREHOUSES}
      value={null}
      onValueChange={onValueChange}
    />
  )
  return onValueChange
}

describe("ResponsiveSelect on touch devices", () => {
  it("renders the OS-native <select> and reports the chosen value", async () => {
    FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: true })
    const onValueChange = renderSelect()

    const picker = screen.getByRole("combobox", { name: "Depósito" })
    expect(picker.tagName).toBe("SELECT")
    await userEvent.selectOptions(picker, "w-norte")

    expect(onValueChange).toHaveBeenCalledWith("w-norte")
  })

  it("shows the placeholder as a disabled first option", () => {
    FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: true })
    renderSelect()

    const placeholder = screen.getByRole("option", {
      name: "Selecione o depósito",
    })
    expect(placeholder).toBeDisabled()
  })
})

describe("ResponsiveSelect with a mouse", () => {
  it("renders shadcn's Select instead of a native <select>", () => {
    FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: false })
    renderSelect()

    const trigger = screen.getByRole("combobox", { name: "Depósito" })
    expect(trigger.tagName).not.toBe("SELECT")
    expect(trigger).toHaveTextContent("Selecione o depósito")
  })
})

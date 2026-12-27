import { render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { buzz, HapticSwitch } from "./read-haptics"

afterEach(() => vi.unstubAllGlobals())

function renderSwitch() {
  const { container } = render(<HapticSwitch ref={null} />)
  const label = container.querySelector("label")
  const input = container.querySelector("input")
  if (!label || !input) throw new Error("HapticSwitch rendered no switch")
  return { label, input }
}

describe("buzz", () => {
  it("vibrates where the browser can, leaving the switch alone", () => {
    const vibrate = vi.fn()
    vi.stubGlobal("navigator", { vibrate })
    const { label, input } = renderSwitch()

    buzz(label)

    expect(vibrate).toHaveBeenCalledWith(60)
    expect(input.checked).toBe(false)
  })

  it("flips the hidden switch on an iPhone, which taps", () => {
    vi.stubGlobal("navigator", {})
    const { label, input } = renderSwitch()

    buzz(label)

    expect(input).toHaveAttribute("switch")
    expect(input.checked).toBe(true)
  })

  it("does nothing while the scanner isn't on the page", () => {
    vi.stubGlobal("navigator", {})

    expect(() => buzz(null)).not.toThrow()
  })
})

describe("HapticSwitch", () => {
  it("stays out of sight and out of the accessibility tree", () => {
    const { label } = renderSwitch()

    expect(label).not.toBeVisible()
    expect(label).toHaveAttribute("aria-hidden", "true")
  })
})

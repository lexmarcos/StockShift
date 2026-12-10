import { afterEach, describe, expect, it, vi } from "vitest"

import { browserWindowOpener } from "./window-opener"

describe("browserWindowOpener", () => {
  afterEach(() => vi.restoreAllMocks())

  it("opens a new tab that can't reach back into the app", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)

    browserWindowOpener.open("https://wa.me/?text=Oi")

    expect(open).toHaveBeenCalledWith(
      "https://wa.me/?text=Oi",
      "_blank",
      "noopener,noreferrer"
    )
  })
})

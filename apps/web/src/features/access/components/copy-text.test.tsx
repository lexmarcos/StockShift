import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"

import { copyText } from "@/lib/clipboard"

import { TemporaryPassword } from "./temporary-password"

// Plain HTTP on a LAN address (phone testing) has no Clipboard API at all.
function removeClipboard(): () => void {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  Reflect.deleteProperty(navigator, "clipboard")
  return () => {
    if (original) Object.defineProperty(navigator, "clipboard", original)
  }
}

describe("without a Clipboard API", () => {
  let restore: (() => void) | undefined
  afterEach(() => restore?.())

  it("copyText reports it couldn't copy", async () => {
    restore = removeClipboard()

    await expect(copyText("abcd-efgh")).resolves.toBe(false)
  })

  it("says how to copy by hand", async () => {
    // user-event installs its own clipboard stub: remove it afterwards.
    const user = userEvent.setup()
    restore = removeClipboard()
    render(<TemporaryPassword password="abcd-efgh" personName="Bia" />)

    await user.click(screen.getByRole("button", { name: "Copiar senha" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não deu para copiar neste navegador."
    )
  })
})

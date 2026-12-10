import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { copyText } from "@/lib/clipboard"

import { TemporaryPassword } from "./temporary-password"

/** A clipboard that refuses, like Safari over plain HTTP on a LAN address. */
class RefusingClipboard {
  writeText(): Promise<void> {
    return Promise.reject(new DOMException("denied", "NotAllowedError"))
  }
}

describe("copyText", () => {
  it("reports success when the clipboard took the text", async () => {
    userEvent.setup()
    await expect(copyText("abcd-efgh")).resolves.toBe(true)
    expect(await navigator.clipboard.readText()).toBe("abcd-efgh")
  })
})

describe("TemporaryPassword", () => {
  it("says how to copy by hand when the browser refuses", async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, "clipboard", {
      value: new RefusingClipboard(),
      configurable: true,
    })
    render(<TemporaryPassword password="abcd-efgh" personName="Bia" />)

    await user.click(screen.getByRole("button", { name: "Copiar senha" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não deu para copiar neste navegador."
    )
    expect(screen.getByText("abcd-efgh")).toHaveClass("select-all")
  })

  it("takes focus when it appears", () => {
    render(<TemporaryPassword password="abcd-efgh" personName="Bia" />)

    expect(screen.getByRole("button", { name: "Copiar senha" })).toHaveFocus()
  })
})

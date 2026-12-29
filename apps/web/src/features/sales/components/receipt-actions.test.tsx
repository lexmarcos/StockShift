import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { fiadoSale } from "@/testing/receipt-fixtures"

import { saleReceipt } from "../utils/receipt-sale"
import { receiptText } from "../utils/receipt-text"
import { ReceiptActions } from "./receipt-actions"
import { SaleReceiptSection } from "./receipt-sale-section"

/** A clipboard that refuses, like Safari over plain HTTP on a LAN address. */
class RefusingClipboard {
  writeText(): Promise<void> {
    return Promise.reject(new DOMException("denied", "NotAllowedError"))
  }
}

const noLogo = () => Promise.resolve(null)

describe("ReceiptActions", () => {
  it("shows the text to copy by hand when the browser can't copy", async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, "clipboard", {
      value: new RefusingClipboard(),
      configurable: true,
    })
    const receipt = saleReceipt(fiadoSale(), "Ana Cosméticos")
    render(<ReceiptActions receipt={receipt} phone={null} loadLogo={noLogo} />)

    await user.click(screen.getByRole("button", { name: "Copiar texto" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não deu para copiar neste navegador. Selecione o texto abaixo e copie."
    )
    const text = screen.getByText((_, element) =>
      Boolean(
        element?.classList.contains("select-all") &&
        element.textContent === receiptText(receipt)
      )
    )
    expect(text).toBeVisible()
  })

  it("keeps WhatsApp waiting while the customer's phone loads", () => {
    const receipt = saleReceipt(fiadoSale(), "Ana Cosméticos")
    render(
      <ReceiptActions
        receipt={receipt}
        phone={null}
        phonePending
        loadLogo={noLogo}
      />
    )

    expect(
      screen.getByRole("button", { name: "Enviar pelo WhatsApp" })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: "Copiar texto" })).toBeEnabled()
  })
})

describe("SaleReceiptSection", () => {
  it("offers no receipt for a cancelled sale, and says why", () => {
    render(<SaleReceiptSection sale={fiadoSale({ status: "cancelled" })} />)

    expect(screen.getByText("Venda cancelada: não tem recibo.")).toBeVisible()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

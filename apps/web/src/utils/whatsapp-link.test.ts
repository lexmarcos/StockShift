import { describe, expect, it } from "vitest"

import { whatsappLink } from "./whatsapp-link"

describe("whatsappLink", () => {
  it("opens the customer's chat: Brazil's 55 before the stored digits", () => {
    expect(whatsappLink("Oi", "84998765432")).toBe(
      "https://wa.me/5584998765432?text=Oi"
    )
    expect(whatsappLink("Oi", "8433211234")).toBe(
      "https://wa.me/558433211234?text=Oi"
    )
  })

  it("lets her pick the contact without a phone (or with one that isn't digits)", () => {
    expect(whatsappLink("Oi", null)).toBe("https://wa.me/?text=Oi")
    expect(whatsappLink("Oi", "(84) 99876-5432")).toBe("https://wa.me/?text=Oi")
  })

  it("encodes the message whole: line breaks, accents, & # ? and +", () => {
    const text = "*Loção* & Co #1?\nR$ 1+1"

    const link = whatsappLink(text, null)

    expect(link).toBe(
      "https://wa.me/?text=*Lo%C3%A7%C3%A3o*%20%26%20Co%20%231%3F%0AR%24%201%2B1"
    )
    expect(new URL(link).searchParams.get("text")).toBe(text)
  })
})

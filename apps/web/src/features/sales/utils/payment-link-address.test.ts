import { describe, expect, it } from "vitest"

import { paymentLinkPageSchema } from "../api/payment-link-schemas"
import { infinitePayAddress } from "./payment-link-address"

describe("infinitePayAddress", () => {
  it.each([
    "https://checkout.infinitepay.com.br/loja?lenc=x",
    "https://infinitepay.io/loja",
    "https://a.b.infinitepay.io/loja",
  ])("takes %s", (address) => {
    expect(infinitePayAddress(address)).toBe(address)
  })

  it.each([
    "http://checkout.infinitepay.com.br/loja",
    "https://evilinfinitepay.io/loja",
    "https://infinitepay.io.evil.com/loja",
    "https://infinitepay.io@evil.com/loja",
    "https://ana:senha@infinitepay.io/loja",
    "https://infinitepay.io:8443/loja",
    "javascript:alert(1)",
    "checkout.infinitepay.com.br/loja",
    `https://infinitepay.io/${"a".repeat(2048)}`,
    "",
  ])("refuses %s", (address) => {
    expect(infinitePayAddress(address)).toBeNull()
  })

  it("leaves a link with a strange address readable, as one without any", () => {
    const item = {
      id: "l-1",
      store: { id: "s-1", name: "Natal" },
      status: "waiting",
      expired: false,
      url: "https://evil.example/pay",
      description: "Kaiak",
      created_at: "2026-12-16T18:00:00Z",
      expires_at: "2026-12-17T18:00:00Z",
      customer: null,
      unit_count: 1,
      total_cents: 6990,
      unsold: null,
    }
    const page = paymentLinkPageSchema.parse({
      items: [item],
      next_cursor: null,
    })
    expect(page.items[0]?.url).toBeNull()
  })
})

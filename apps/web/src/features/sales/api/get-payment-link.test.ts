import { describe, expect, it } from "vitest"

import type { PaymentLink } from "@/types/api"

import { withKnownProblem } from "./get-payment-link"

const LINK: PaymentLink = {
  id: "l-1",
  store: { id: "s-1", name: "Natal" },
  status: "waiting",
  expired: false,
  url: null,
  url_problem: null,
  description: "Kaiak",
  created_at: "2026-12-16T18:00:00Z",
  created_by: { id: "u-1", display_name: "Ana" },
  expires_at: "2026-12-17T18:00:00Z",
  lines: [],
  subtotal_cents: 6990,
  discount_cents: 0,
  total_cents: 6990,
}

describe("withKnownProblem", () => {
  const before: PaymentLink = { ...LINK, url_problem: "refused" }

  it("keeps why there is no address over a later read", () => {
    expect(withKnownProblem(before, LINK).url_problem).toBe("refused")
    const newer: PaymentLink = { ...LINK, url_problem: "unavailable" }
    expect(withKnownProblem(before, newer).url_problem).toBe("unavailable")
  })

  it("forgets it once there is an address or a decision, or nothing was known", () => {
    const sent = { ...LINK, url: "https://infinitepay.io/x" }
    expect(withKnownProblem(before, sent).url_problem).toBeNull()
    const gone: PaymentLink = { ...LINK, status: "cancelled" }
    expect(withKnownProblem(before, gone).url_problem).toBeNull()
    expect(withKnownProblem(undefined, LINK).url_problem).toBeNull()
  })
})

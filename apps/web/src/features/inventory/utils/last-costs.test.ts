import { describe, expect, it } from "vitest"

import type { EntryItemView, VariantRef } from "@/types/api"

import { addVariant, newEntryDraft, updateItem } from "./entry-draft"
import { lastCost, rememberCosts, withServerCost } from "./last-costs"

const SABONETE: VariantRef = {
  id: "v-sab",
  label: null,
  product: { id: "p-sab", name: "Sabonete", brand: null },
}

function item(variantId: string, cents: number | null): EntryItemView {
  return {
    variant: { ...SABONETE, id: variantId },
    lot: { id: "lot-1", code: null, expires_on: null },
    quantity: 1,
    unit_cost_cents: cents,
    unit_codes: ["7K3QX9M"],
  }
}

describe("the phone's remembered costs", () => {
  it("remembers what an entry recorded, per user, skipping hidden costs", () => {
    rememberCosts(localStorage, "ana", {
      items: [item("v-sab", 450), item("v-kaiak", null)],
    })

    expect(lastCost(localStorage, "ana", "v-sab")).toBe("4,50")
    expect(lastCost(localStorage, "ana", "v-kaiak")).toBeUndefined()
    expect(lastCost(localStorage, "bia", "v-sab")).toBeUndefined()
  })
})

describe("withServerCost", () => {
  const line = { id: "l1", cost: "3,90" }
  const draft = addVariant(newEntryDraft(), SABONETE, line)

  it("puts the company's cost on a line still holding its first cost", () => {
    const next = withServerCost(draft, line, "4,50")

    expect(next.items[0]?.cost).toBe("4,50")
  })

  it("fills a line born empty (nothing remembered on this phone)", () => {
    const empty = { id: "l2" }
    const born = addVariant(newEntryDraft(), SABONETE, empty)

    expect(withServerCost(born, empty, "4,50").items[0]?.cost).toBe("4,50")
  })

  it("never replaces a cost she typed meanwhile, even emptied", () => {
    for (const typed of ["5", ""]) {
      const edited = updateItem(draft, "l1", { cost: typed })

      expect(withServerCost(edited, line, "4,50")).toBe(edited)
    }
  })

  it("leaves a draft awaiting 'Tentar de novo', a line gone or an equal cost alone", () => {
    const uncertain = { ...draft, uncertain: true }

    expect(withServerCost(uncertain, line, "4,50")).toBe(uncertain)
    expect(withServerCost(draft, { id: "gone", cost: "3,90" }, "4,50")).toBe(
      draft
    )
    expect(withServerCost(draft, line, "3,90")).toBe(draft)
  })
})

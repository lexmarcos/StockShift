import { describe, expect, it } from "vitest"

import type { DraftItem, EntryDraft } from "./entry-draft"
import { draftIsReady, entryRequest, itemProblems } from "./entry-request"

const ITEM: DraftItem = {
  id: "l1",
  variant: {
    id: "v1",
    label: null,
    product: { id: "p1", name: "Ekos", brand: null },
  },
  lotCode: "",
  expiry: "",
  quantity: 3,
  cost: "24,90",
}

const DRAFT: EntryDraft = {
  idempotencyKey: "key-1",
  storeId: "s1",
  kind: "purchase",
  items: [ITEM],
  missedCodes: [],
  uncertain: false,
}

describe("itemProblems", () => {
  it("accepts a line with a cost and a quantity (lot and expiry optional)", () => {
    expect(itemProblems(ITEM)).toEqual({})
    expect(itemProblems({ ...ITEM, cost: "0" })).toEqual({})
  })

  it("names each problem on its field", () => {
    expect(itemProblems({ ...ITEM, cost: "" }).cost).toMatch(/Informe o custo/)
    expect(itemProblems({ ...ITEM, cost: "2,999" }).cost).toMatch(/2 casas/)
    expect(itemProblems({ ...ITEM, quantity: 0 }).quantity).toBe(
      "Quantidade de 1 a 500."
    )
    expect(itemProblems({ ...ITEM, quantity: 501 }).quantity).toBeDefined()
    expect(itemProblems({ ...ITEM, lotCode: "x".repeat(61) }).lotCode).toMatch(
      /60 caracteres/
    )
    expect(itemProblems({ ...ITEM, expiry: "03/2" }).expiry).toBe(
      "Use mês e ano, como 03/28."
    )
    expect(itemProblems({ ...ITEM, expiry: "13/28" }).expiry).toBe(
      "Mês de 01 a 12, como 03/28."
    )
  })

  it("takes the expiries the API takes (2000-01 to 2199-12)", () => {
    for (const expiry of ["12/1999", "01/2200", "00/27"])
      expect(itemProblems({ ...ITEM, expiry }).expiry).toBeDefined()
    for (const expiry of ["01/2000", "12/2199", "03/27", ""])
      expect(itemProblems({ ...ITEM, expiry }).expiry).toBe(undefined)
  })

  it("counts the lot code's characters, not UTF-16 units", () => {
    expect(itemProblems({ ...ITEM, lotCode: "😀".repeat(60) }).lotCode).toBe(
      undefined
    )
    expect(itemProblems({ ...ITEM, lotCode: "😀".repeat(61) }).lotCode).toMatch(
      /60 caracteres/
    )
  })
})

describe("draftIsReady", () => {
  it("needs a store, at least one line and every line valid", () => {
    expect(draftIsReady(DRAFT)).toBe(true)
    expect(draftIsReady({ ...DRAFT, storeId: null })).toBe(false)
    expect(draftIsReady({ ...DRAFT, items: [] })).toBe(false)
    expect(draftIsReady({ ...DRAFT, items: [{ ...ITEM, cost: "" }] })).toBe(
      false
    )
  })
})

describe("entryRequest", () => {
  it("sends the draft's key, cents, the month's last day, and null for a blank lot or expiry", () => {
    expect(
      entryRequest({
        ...DRAFT,
        items: [ITEM, { ...ITEM, id: "l2", lotCode: " L77 ", expiry: "02/28" }],
      })
    ).toEqual({
      store_id: "s1",
      idempotency_key: "key-1",
      kind: "purchase",
      items: [
        {
          variant_id: "v1",
          lot_code: null,
          expires_on: null,
          quantity: 3,
          unit_cost_cents: 2490,
        },
        {
          variant_id: "v1",
          lot_code: "L77",
          expires_on: "2028-02-29",
          quantity: 3,
          unit_cost_cents: 2490,
        },
      ],
    })
  })

  it("says when the stock was already owned", () => {
    expect(entryRequest({ ...DRAFT, kind: "opening" }).kind).toBe("opening")
  })

  it("refuses a draft that isn't ready", () => {
    expect(() => entryRequest({ ...DRAFT, storeId: null })).toThrow(/store/)
    expect(() =>
      entryRequest({ ...DRAFT, items: [{ ...ITEM, cost: "abc" }] })
    ).toThrow(/cost "abc"/)
    expect(() =>
      entryRequest({ ...DRAFT, items: [{ ...ITEM, expiry: "13/28" }] })
    ).toThrow(/expiry "13\/28"/)
  })
})

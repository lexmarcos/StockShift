import { describe, expect, it } from "vitest"

import type { UnitForSale } from "@/types/api"

import { addRow, changeRow, removeRow } from "./payment-rows"
import {
  addSaleLine,
  loadSaleDraft,
  MAX_SALE_UNITS,
  newSaleDraft,
  removeSaleLine,
  saleDraftKey,
  saleLine,
  saleSubtotal,
  saveSaleDraft,
  startSaleIn,
} from "./sale-draft"

class MemoryStorage {
  readonly values = new Map<string, string>()
  getItem(key: string) {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
  removeItem(key: string) {
    this.values.delete(key)
  }
}

const KAIAK: UnitForSale = {
  code: "7K3QX9M",
  variant: {
    id: "v-kaiak-25",
    label: "25 ml",
    product: { id: "p-kaiak", name: "Kaiak", brand: null },
  },
  photo_url: null,
  lot: { id: "lot-1", code: "KA77", expires_on: "2027-03-01" },
  price_cents: 6990,
  cost_cents: 3000,
  sellable: true,
  refusal: null,
}

const fixedKey = () => "key-1"

describe("sale draft", () => {
  it("starts with one payment row and the key it's born with", () => {
    const draft = newSaleDraft(fixedKey)
    expect(draft).toMatchObject({
      idempotencyKey: "key-1",
      lines: [],
      payments: [{ method: "pix", amount: "" }],
      uncertain: false,
    })
  })

  it("keeps a unit once, never its cost, and sums the prices", () => {
    const line = saleLine(KAIAK)
    expect(line).not.toHaveProperty("costCents")
    const once = addSaleLine(newSaleDraft(fixedKey), line)
    const twice = addSaleLine(once, line)
    expect(twice.lines).toHaveLength(1)
    expect(saleSubtotal(twice)).toBe(6990)
    expect(removeSaleLine(twice, KAIAK.code).lines).toEqual([])
  })

  it("stops at 200 units", () => {
    let draft = newSaleDraft(fixedKey)
    for (let n = 0; n < MAX_SALE_UNITS; n += 1)
      draft = addSaleLine(draft, { ...saleLine(KAIAK), code: `C${n}` })
    expect(addSaleLine(draft, saleLine(KAIAK)).lines).toHaveLength(200)
  })

  it("survives a reload per user, and a damaged one starts over", () => {
    const storage = new MemoryStorage()
    const draft = addSaleLine(newSaleDraft(fixedKey), saleLine(KAIAK))
    saveSaleDraft(storage, "u1", draft)
    expect(loadSaleDraft(storage, "u1")).toEqual(draft)
    expect(loadSaleDraft(storage, "u2", () => "key-2").idempotencyKey).toBe(
      "key-2"
    )
    storage.setItem(saleDraftKey("u1"), '{"lines": "oops"}')
    expect(loadSaleDraft(storage, "u1", () => "key-3").idempotencyKey).toBe(
      "key-3"
    )
  })

  it("happens in the current store until a unit is read or it awaits a retry", () => {
    const empty = newSaleDraft(fixedKey)
    expect(startSaleIn(empty, "store-natal").storeId).toBe("store-natal")
    const read = addSaleLine(
      { ...empty, storeId: "store-natal" },
      saleLine(KAIAK)
    )
    expect(startSaleIn(read, "store-janduis").storeId).toBe("store-natal")
    const waiting = { ...empty, storeId: "store-natal", uncertain: true }
    expect(startSaleIn(waiting, "store-janduis").storeId).toBe("store-natal")
  })
})

describe("payment rows", () => {
  it("splits one row into two empty ones with another method", () => {
    expect(addRow([{ method: "pix", amount: "" }])).toEqual([
      { method: "pix", amount: "" },
      { method: "cash", amount: "" },
    ])
  })

  it("adds the next unused method, changes and removes rows", () => {
    const rows = addRow([
      { method: "cash", amount: "10" },
      { method: "pix", amount: "5" },
    ])
    expect(rows.at(-1)).toEqual({ method: "debit_card", amount: "" })
    expect(changeRow(rows, 0, { amount: "12" })[0]).toEqual({
      method: "cash",
      amount: "12",
    })
    expect(removeRow(rows, 1).map((r) => r.method)).toEqual([
      "cash",
      "debit_card",
    ])
    expect(removeRow([{ method: "pix", amount: "" }], 0)).toHaveLength(1)
  })
})

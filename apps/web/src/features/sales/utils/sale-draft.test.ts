import { describe, expect, it } from "vitest"

import type { UnitForSale } from "@/types/api"

import { addRefundRow, addRow, changeRow, removeRow } from "./payment-rows"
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
  type SaleDraft,
} from "./sale-draft"
import { UNCHOSEN_ROW } from "./sale-money"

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

/** What a draft saved before `asksMethod` opens as. */
function reopened(change: Partial<SaleDraft>) {
  const storage = new MemoryStorage()
  const old = { ...newSaleDraft(fixedKey), ...change }
  storage.setItem(saleDraftKey("u1"), JSON.stringify(old))
  return loadSaleDraft(storage, "u1")
}

describe("sale draft", () => {
  it("starts with one payment row and the key it's born with", () => {
    const draft = newSaleDraft(fixedKey)
    expect(draft).toMatchObject({
      idempotencyKey: "key-1",
      lines: [],
      payments: [{ method: null, amount: "" }],
      uncertain: false,
    })
  })

  describe("saved before the app asked how it is paid", () => {
    const PIX = { method: "pix", amount: "" } as const

    it("asks for the method it had started with, Pix", () => {
      expect(reopened({ payments: [PIX] }).payments).toEqual([UNCHOSEN_ROW])
      // The rows don't go in a link's request: nothing was sent as Pix.
      expect(
        reopened({ payments: [PIX], uncertain: true, sent: "link" }).payments
      ).toEqual([UNCHOSEN_ROW])
    })

    it.each<[string, Partial<SaleDraft>]>([
      ["another method", { payments: [{ method: "cash", amount: "" }] }],
      [
        "a split",
        {
          payments: [
            { method: "pix", amount: "10,00" },
            { method: "cash", amount: "5,00" },
          ],
        },
      ],
      ["a sale already sent", { payments: [PIX], uncertain: true }],
    ])("keeps %s", (_, change) => {
      expect(reopened(change)).toMatchObject(change)
    })

    it("keeps the Pix she chose since", () => {
      const storage = new MemoryStorage()
      const draft = { ...newSaleDraft(fixedKey), payments: [PIX] }
      saveSaleDraft(storage, "u1", draft)
      expect(loadSaleDraft(storage, "u1")).toEqual(draft)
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
  it("splits one row into two without amounts, the new one still to choose", () => {
    expect(addRow([{ method: "pix", amount: "10" }])).toEqual([
      { method: "pix", amount: "" },
      UNCHOSEN_ROW,
    ])
  })

  it("adds a refund on the next unused method, changes and removes rows", () => {
    const rows = addRefundRow([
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

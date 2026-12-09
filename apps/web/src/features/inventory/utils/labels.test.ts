import { describe, expect, it } from "vitest"

import type { Entry } from "@/types/api"

import { entryLabels, labelsFileName } from "./labels"

const ENTRY: Entry = {
  id: "entry-1",
  store: { id: "store-1", name: "Janduís Centro" },
  created_at: "2026-12-09T15:00:00Z",
  created_by: { id: "user-1", display_name: "Ana" },
  note: null,
  items: [
    {
      variant: {
        id: "v-1",
        label: "25 ml",
        product: { id: "p-1", name: "Kaiak", brand: null },
      },
      lot: { id: "lot-1", code: "KA77", expires_on: "2027-03-31" },
      quantity: 2,
      unit_cost_cents: 3990,
      unit_codes: ["7K3QX9M", "A2B3C4D"],
    },
    {
      variant: {
        id: "v-2",
        label: null,
        product: { id: "p-2", name: "Sabonete", brand: null },
      },
      lot: { id: "lot-2", code: null, expires_on: null },
      quantity: 1,
      unit_cost_cents: 450,
      unit_codes: ["ZZZZZZZ"],
    },
  ],
}

describe("entryLabels", () => {
  it("makes one label per unit, in the entry's order", () => {
    expect(entryLabels(ENTRY)).toEqual([
      {
        code: "7K3QX9M",
        productName: "Kaiak",
        variantLabel: "25 ml",
        lotCode: "KA77",
        expiresOn: "2027-03-31",
      },
      {
        code: "A2B3C4D",
        productName: "Kaiak",
        variantLabel: "25 ml",
        lotCode: "KA77",
        expiresOn: "2027-03-31",
      },
      {
        code: "ZZZZZZZ",
        productName: "Sabonete",
        variantLabel: null,
        lotCode: null,
        expiresOn: null,
      },
    ])
  })
})

describe("labelsFileName", () => {
  it("names the PDF by day and store, without accents or spaces", () => {
    expect(labelsFileName(ENTRY)).toBe("etiquetas-2026-12-09-janduis-centro")
  })

  it("uses the company's day, not UTC's", () => {
    const evening = { ...ENTRY, created_at: "2026-12-10T01:30:00Z" }
    expect(labelsFileName(evening)).toBe("etiquetas-2026-12-09-janduis-centro")
  })
})

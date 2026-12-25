import { describe, expect, it } from "vitest"

import { entryKindText, stockWords } from "./stock-words"

describe("stockWords", () => {
  it("abbreviates units and counts lots in the plural", () => {
    expect(stockWords({ in_stock: 12, lots: 3 })).toEqual({
      shown: "12 un. · 3 lotes",
      spoken: "12 unidades em 3 lotes",
    })
  })

  it("uses the singular for one unit and one lot", () => {
    expect(stockWords({ in_stock: 1, lots: 1 })).toEqual({
      shown: "1 un. · 1 lote",
      spoken: "1 unidade em 1 lote",
    })
  })

  it("says Sem estoque in words at zero", () => {
    expect(stockWords({ in_stock: 0, lots: 0 })).toEqual({
      shown: "Sem estoque",
      spoken: "Sem estoque",
    })
  })

  it("groups thousands the Brazilian way", () => {
    expect(stockWords({ in_stock: 1234, lots: 2 }).shown).toBe(
      "1.234 un. · 2 lotes"
    )
  })
})

describe("entryKindText", () => {
  it("tells a purchase from what was already there", () => {
    expect(entryKindText("purchase")).toBe("Compra")
    expect(entryKindText("opening")).toBe("Estoque que já existia")
  })
})

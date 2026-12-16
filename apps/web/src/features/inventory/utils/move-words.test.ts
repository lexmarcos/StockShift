import { describe, expect, it } from "vitest"

import type { UnitLine } from "@/types/api"

import {
  readCount,
  transferProgress,
  transferStatusWords,
  unexpectedWords,
} from "./move-words"
import { groupByVariant } from "./unit-groups"

describe("transfer words", () => {
  it("says the status and how far it got", () => {
    expect(transferStatusWords("completed")).toBe("Concluída")
    expect(
      transferProgress({ in_transit: 3, received: 2, returned: 0, lost: 0 })
    ).toBe("2 de 5 recebidas")
    expect(
      transferProgress({ in_transit: 0, received: 1, returned: 1, lost: 2 })
    ).toBe("1 de 4 recebidas · 1 devolvida · 2 perdidas")
  })
})

describe("count words", () => {
  it("says why a unit wasn't expected, and the tally", () => {
    expect(unexpectedWords("other_store")).toBe("Está no estoque de outra loja")
    expect(unexpectedWords("written_off")).toBe("Já teve baixa")
    expect(readCount(1)).toBe("1 lida")
    expect(readCount(12)).toBe("12 lidas")
  })
})

function line(code: string, id: string, name: string, label: string | null) {
  const unit: UnitLine = {
    code,
    variant: { id, label, product: { id: `p-${id}`, name, brand: null } },
    lot: { id: "lot", code: null, expires_on: null },
  }
  return unit
}

describe("groupByVariant", () => {
  it("groups by variant, by name ignoring accents, codes in order", () => {
    const groups = groupByVariant([
      line("Z2222222", "v2", "Sabonete", null),
      line("B3333333", "v1", "Água de colônia", "100 ml"),
      line("A4444444", "v2", "Sabonete", null),
    ])

    expect(groups.map((g) => g.variant.id)).toEqual(["v1", "v2"])
    expect(groups[1]?.units.map((u) => u.code)).toEqual([
      "A4444444",
      "Z2222222",
    ])
  })

  it("puts 50 ml before 100 ml, like the API's lists", () => {
    const groups = groupByVariant([
      line("A4444444", "v100", "Kaiak", "100 ml"),
      line("B3333333", "v50", "Kaiak", "50 ml"),
    ])

    expect(groups.map((g) => g.variant.id)).toEqual(["v50", "v100"])
  })
})

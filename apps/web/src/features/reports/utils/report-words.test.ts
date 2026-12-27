import { describe, expect, it } from "vitest"

import type { ExpiryGroupTotal, FiadoCustomer } from "@/types/api"

import {
  expiringWords,
  lateWords,
  profitLine,
  profitWords,
  restockFacts,
  restockFactsAt,
  runningLowWords,
  unitsAtCost,
} from "./report-words"

function plain(text: string | null): string | null {
  return text === null ? null : text.replace(/\s/g, " ")
}

function owes(late_cents: number): FiadoCustomer {
  return {
    customer: { id: `c-${late_cents}`, name: "Maria" },
    phone: null,
    balance_cents: 10000,
    late_cents,
    late_installments: late_cents > 0 ? 1 : 0,
    late_old_debts: 0,
    oldest_due_on: null,
    days_late: 0,
    next_due_on: null,
  }
}

function total(units: number) {
  return { units, reserved_units: 0, cost_cents: null }
}

function groups(expired: number, soon: number): ExpiryGroupTotal[] {
  return [
    { group: "expired", total: total(expired) },
    { group: "within_30_days", total: total(soon) },
    { group: "within_60_days", total: total(9) },
    { group: "within_90_days", total: total(9) },
  ]
}

describe("profit", () => {
  it("calls a loss a loss, not a negative profit", () => {
    expect(profitWords(-500).label).toBe("Prejuízo nas vendas")
    expect(plain(profitWords(-500).amount)).toBe("R$ 5,00")
    expect(profitWords(0).label).toBe("Lucro das vendas")
  })

  it.each([
    [4, 10000, 3500, "lucro R$ 35,00"], // too few units for a margin
    [5, 10000, 3500, "lucro R$ 35,00 (35% do vendido)"],
    [9, 0, 0, "lucro R$ 0,00"], // all given away: no price to compare with
    [9, 5000, -200, "prejuízo R$ 2,00"],
    [9, 5000, null, null], // hidden without costs.view
  ])("%i units, %i sold, %s profit → %s", (units, net, profit, words) => {
    expect(
      plain(profitLine({ units, net_cents: net, profit_cents: profit }))
    ).toBe(words)
  })
})

describe("what needs attention", () => {
  it("counts who is late, and says when there may be more", () => {
    const late = (count: number, onTime: number, next: string | null) =>
      plain(
        lateWords({
          late_cents: 12000,
          items: [
            ...Array.from({ length: count }, () => owes(100)),
            ...Array.from({ length: onTime }, () => owes(0)),
          ],
          next_cursor: next,
        })
      )
    expect(late(1, 3, null)).toBe("R$ 120,00 de 1 pessoa")
    expect(late(2, 0, null)).toBe("R$ 120,00 de 2 pessoas")
    // Someone on time closes the late ones: the next page has none.
    expect(late(2, 1, "more")).toBe("R$ 120,00 de 2 pessoas")
    expect(late(30, 0, "more")).toBe("R$ 120,00 de mais de 30 pessoas")
    expect(lateWords({ late_cents: 0, items: [owes(0)] })).toBeNull()
  })

  it.each([
    [2, 5, "2 unidades vencidas, 5 vencem em até 30 dias"],
    [1, 1, "1 unidade vencida, 1 vence em até 30 dias"],
    [0, 1, "1 unidade vence em até 30 dias"],
    [3, 0, "3 unidades vencidas"],
    [0, 0, null], // 31 to 90 days can wait
  ])("%i expired, %i soon → %s", (expired, soon, words) => {
    expect(expiringWords(groups(expired, soon))).toBe(words)
  })

  it("says nothing with nothing running low", () => {
    expect(runningLowWords({ items: [] })).toBeNull()
  })
})

describe("restockFacts", () => {
  it.each([
    [4, 1, 0, "Vendeu 4 em 60 dias, tem 1"],
    [4, 0, 0, "Vendeu 4 em 60 dias, não tem mais"],
    [6, 1, 2, "Vendeu 6 em 60 dias, tem 1 e 2 a caminho"],
    [6, 0, 2, "Vendeu 6 em 60 dias, não tem mais e 2 a caminho"],
  ])("%i sold, %i left, %i coming → %s", (sold, left, incoming, words) => {
    const item = {
      sold_units: sold,
      available_units: left,
      incoming_units: incoming,
    }
    expect(restockFacts(item, 60)).toBe(words)
    const store = { id: "store-natal", name: "Natal" }
    expect(restockFactsAt({ ...item, store }, 60)).toBe(
      words.replace("Vendeu", "Natal: vendeu")
    )
  })
})

it("leaves a hidden cost out", () => {
  expect(unitsAtCost({ units: 3, cost_cents: null })).toBe("3 unidades")
  expect(plain(unitsAtCost({ units: 1, cost_cents: 4000 }))).toBe(
    "1 unidade, R$ 40,00 de custo"
  )
})

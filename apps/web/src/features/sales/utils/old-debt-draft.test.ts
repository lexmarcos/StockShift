import { describe, expect, it } from "vitest"

import { cardData } from "@/testing/old-debt-fixtures"

import { cardFacts, sameName, typedFacts } from "./old-debt-draft"

describe("cardFacts", () => {
  it("sends the card without what was only for the reading", () => {
    expect(cardFacts(cardData({ due_on: "2027-01-31" }))).toEqual({
      opening_cents: 4000,
      amount_cents: 15_000,
      as_of: "2026-03-01",
      due_on: "2027-01-31",
      note: null,
      lines: [
        {
          kind: "purchase",
          amount_cents: 12_000,
          happened_on: "2026-02-10",
          description: "Kit de banho",
        },
        {
          kind: "payment",
          amount_cents: 1000,
          happened_on: null,
          description: null,
        },
      ],
    })
  })
})

describe("typedFacts", () => {
  const typed = { amount: "150,00", asOf: "2026-12-21", dueOn: "", note: " " }

  it("counts the whole balance as owed before any line", () => {
    expect(typedFacts(typed)).toEqual({
      opening_cents: 15_000,
      amount_cents: 15_000,
      as_of: "2026-12-21",
      due_on: null,
      note: null,
      lines: [],
    })
  })

  it("keeps a deadline and a trimmed note, and refuses a bad amount", () => {
    expect(
      typedFacts({ ...typed, dueOn: "2027-01-31", note: " Caderno azul " })
    ).toMatchObject({ due_on: "2027-01-31", note: "Caderno azul" })
    expect(() => typedFacts({ ...typed, amount: "x" })).toThrow('got "x"')
  })
})

describe("sameName", () => {
  it("ignores case, accents and spaces around", () => {
    expect(sameName(" JANDUIS", "Janduís")).toBe(true)
    expect(sameName("Natal", "Janduís")).toBe(false)
  })
})

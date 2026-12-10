import { describe, expect, it } from "vitest"

import {
  addMonths,
  firstDueProblem,
  planOf,
} from "@/testing/fake-sales-fiado-rules"
import { paymentsProblem } from "@/testing/fake-sales-rules"
import { seededRandom } from "@/testing/seeded-random"

import {
  defaultFirstDue,
  fiadoProblem,
  firstDueRange,
  installmentPlan,
  isCalendarDay,
  monthsAfter,
  planSummary,
} from "./installment-plan"

/** A random real day between 2024 and 2031, days 28–31 four times as often. */
function randomDay(next: () => number): string {
  const year = 2024 + Math.floor(next() * 8)
  const month = 1 + Math.floor(next() * 12)
  const late = next() < 0.5
  const day = late ? 28 + Math.floor(next() * 4) : 1 + Math.floor(next() * 28)
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
  return isCalendarDay(iso) ? iso : `${iso.slice(0, 8)}28`
}

describe("monthsAfter", () => {
  it.each([
    ["2027-01-31", 1, "2027-02-28"],
    ["2027-01-31", 2, "2027-03-31"],
    ["2027-01-31", 3, "2027-04-30"],
    ["2028-01-31", 1, "2028-02-29"],
    ["2027-01-29", 1, "2027-02-28"],
    ["2028-01-29", 1, "2028-02-29"],
    ["2027-01-30", 1, "2027-02-28"],
    ["2026-12-10", 1, "2027-01-10"],
    ["2026-12-31", 12, "2027-12-31"],
    ["2027-08-31", 6, "2028-02-29"],
    ["2099-11-30", 3, "2100-02-28"],
  ])("%s + %i months is %s", (first, months, due) => {
    expect(monthsAfter(first, months)).toBe(due)
  })

  it("matches the fake's own month rule on generated days", () => {
    const next = seededRandom(24)
    for (let run = 0; run < 500; run += 1) {
      const first = randomDay(next)
      const months = Math.floor(next() * 13)
      expect(monthsAfter(first, months), `${first} + ${months}`).toBe(
        addMonths(first, months)
      )
    }
  })

  it("refuses a day that isn't one", () => {
    expect(() => monthsAfter("2027-02-30", 1)).toThrow(RangeError)
    expect(isCalendarDay("2027-02-29")).toBe(false)
    expect(isCalendarDay("2028-02-29")).toBe(true)
    expect(isCalendarDay("2027-1-05")).toBe(false)
  })
})

describe("installmentPlan", () => {
  it("splits equally with the leftover cents on the last, a month apart", () => {
    expect(installmentPlan(10_000, 3, "2027-01-31")).toEqual([
      { number: 1, dueOn: "2027-01-31", amountCents: 3333 },
      { number: 2, dueOn: "2027-02-28", amountCents: 3333 },
      { number: 3, dueOn: "2027-03-31", amountCents: 3334 },
    ])
  })

  it("adds up, keeps every installment within a cent of the others, and matches the fake", () => {
    const next = seededRandom(7)
    for (let run = 0; run < 500; run += 1) {
      const count = 1 + Math.floor(next() * 12)
      const amount = count + Math.floor(next() * 500_000)
      const first = randomDay(next)
      const plan = installmentPlan(amount, count, first)
      const cents = plan.map((i) => i.amountCents)
      const label = `${amount} in ${count} from ${first}`
      expect(
        cents.reduce((a, b) => a + b, 0),
        label
      ).toBe(amount)
      expect(Math.min(...cents), label).toBeGreaterThanOrEqual(1)
      expect(
        cents.slice(0, -1).every((c) => c === cents[0]),
        label
      ).toBe(true)
      expect((cents.at(-1) ?? 0) - (cents[0] ?? 0), label).toBeLessThan(count)
      expect(
        plan.map((i) => ({
          number: i.number,
          dueOn: i.dueOn,
          amount: i.amountCents,
        })),
        label
      ).toEqual(planOf(amount, count, first))
    }
  })

  it("says the plan in one line", () => {
    expect(planSummary(installmentPlan(10_000, 3, "2027-01-10"))).toBe(
      "3 parcelas de R$ 33,33, a última de R$ 33,34"
    )
    expect(planSummary(installmentPlan(9_000, 3, "2027-01-10"))).toBe(
      "3 parcelas de R$ 30,00"
    )
    expect(planSummary(installmentPlan(10_000, 1, "2027-01-10"))).toBe(
      "1 parcela de R$ 100,00 em 10/01/2027"
    )
  })
})

describe("first due date", () => {
  it("starts the same day next month, clamped", () => {
    expect(defaultFirstDue("2026-12-10")).toBe("2027-01-10")
    expect(defaultFirstDue("2027-01-31")).toBe("2027-02-28")
    expect(defaultFirstDue("2028-01-30")).toBe("2028-02-29")
  })

  it("may fall from the sale's day to 12 months later, like the fake checks", () => {
    const next = seededRandom(3)
    for (let run = 0; run < 300; run += 1) {
      const today = randomDay(next)
      const { earliest, latest } = firstDueRange(today)
      expect(earliest).toBe(today)
      const first = randomDay(next)
      const inside = first >= earliest && first <= latest
      const problem = fiadoProblem({
        amountCents: 100,
        count: 1,
        firstDueOn: first,
        hasCustomer: true,
        today,
      })
      expect(problem === null, `${first} on ${today}`).toBe(inside)
      expect(firstDueProblem(first, today) === null).toBe(inside)
    }
  })
})

describe("the fake's payment rows (FakeSalesApi mirrors parse_payments)", () => {
  const terms = { count: 3, first_due_on: "2027-01-10" }

  it("checks each row in order, the fiado count only after every row", () => {
    expect(
      paymentsProblem([
        { method: "fiado", amount_cents: 300, installments: terms },
        { method: "fiado", amount_cents: 2, installments: terms },
      ])
    ).toBe(
      "fiado of 2 cents can't be split into 3 installments of at least 1 cent"
    )
    expect(
      paymentsProblem([
        { method: "fiado", amount_cents: 300, installments: terms },
        { method: "fiado", amount_cents: 300, installments: terms },
      ])
    ).toBe("payments has 2 fiado rows; put the whole fiado amount in one")
    expect(paymentsProblem([{ method: "fiado", amount_cents: 300 }])).toBe(
      "payments[0].installments is required for fiado: {count, first_due_on}"
    )
    expect(
      paymentsProblem([
        { method: "pix", amount_cents: 300, installments: terms },
      ])
    ).toBe("payments[0].installments only goes with method fiado")
    expect(
      paymentsProblem([
        {
          method: "fiado",
          amount_cents: 300,
          installments: { count: 0, first_due_on: "2027-02-30" },
        },
      ])
    ).toBe("payments[0].installments.count must be 1..12, got 0")
    expect(
      paymentsProblem([
        {
          method: "fiado",
          amount_cents: 300,
          installments: { count: 2, first_due_on: "2027-02-30" },
        },
      ])
    ).toBe(
      'payments[0].installments.first_due_on "2027-02-30" is not a date in YYYY-MM-DD form'
    )
  })
})

describe("fiadoProblem", () => {
  const base = {
    amountCents: 10_000,
    count: 3,
    firstDueOn: "2027-01-10",
    hasCustomer: true,
    today: "2026-12-10",
  }

  it("asks for the customer first, then the count, the date and the cents", () => {
    expect(fiadoProblem({ ...base, hasCustomer: false })).toEqual({
      field: "customer",
      message: "Fiado precisa de cliente: escolha quem vai pagar depois.",
    })
    expect(fiadoProblem({ ...base, count: 13 })?.field).toBe("count")
    expect(fiadoProblem({ ...base, firstDueOn: "" })).toEqual({
      field: "firstDueOn",
      message: "Escolha a data da primeira parcela.",
    })
    expect(fiadoProblem({ ...base, firstDueOn: "2026-12-09" })).toEqual({
      field: "firstDueOn",
      message: "A primeira parcela vence entre 10/12/2026 e 10/12/2027.",
    })
    expect(fiadoProblem({ ...base, amountCents: 2 })).toEqual({
      field: "count",
      message:
        "R$ 0,02 não dá 3 parcelas de pelo menos R$ 0,01. Diminua as parcelas.",
    })
    expect(fiadoProblem(base)).toBeNull()
  })
})

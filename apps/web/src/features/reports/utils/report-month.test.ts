import { describe, expect, it } from "vitest"

import {
  chosenMonth,
  monthDays,
  monthsAway,
  monthTitle,
  periodWords,
} from "./report-month"

describe("chosenMonth", () => {
  it.each([
    ["2026-11", "2026-11"],
    ["2026-12", null], // the current month needs no address
    ["2027-01", null], // hasn't come
    ["1999-12", null], // before the API's bound
    ["2026-13", null],
    ["dezembro", null],
    ["", null],
    [null, null],
  ])("%s on 25/12/2026 → %s", (raw, month) => {
    expect(chosenMonth(raw, "2026-12-25")).toBe(month)
  })
})

describe("monthsAway", () => {
  it.each([
    ["2026-12", 1, "2027-01"],
    ["2027-01", -1, "2026-12"],
    ["2026-06", 0, "2026-06"],
    ["2026-02", -14, "2024-12"],
  ])("%s %i → %s", (month, count, expected) => {
    expect(monthsAway(month, count)).toBe(expected)
  })

  it("comes back to where it left, across years", () => {
    for (let count = -30; count <= 30; count += 1)
      expect(monthsAway(monthsAway("2026-07", count), -count)).toBe("2026-07")
  })

  it("refuses what isn't a month", () => {
    expect(() => monthsAway("2026-12-25", 1)).toThrow(
      'expected a month as YYYY-MM, got "2026-12-25"'
    )
  })
})

describe("monthDays", () => {
  it.each([
    ["2026-11", "2026-11-30"],
    ["2026-12", "2026-12-31"],
    ["2027-02", "2027-02-28"],
    ["2028-02", "2028-02-29"],
  ])("%s ends on %s", (month, to) => {
    expect(monthDays(month)).toEqual({ from: `${month}-01`, to })
  })
})

describe("periodWords", () => {
  it.each([
    ["2026-11-01", "2026-11-25", "1 a 25 de novembro"],
    ["2026-11-01", "2026-11-30", "novembro"],
    ["2026-11-01", "2026-11-01", "1º de novembro"],
    ["2025-12-01", "2025-12-31", "dezembro de 2025"],
    ["2025-12-01", "2025-12-10", "1 a 10 de dezembro de 2025"],
  ])("%s to %s, seen in 2026 → %s", (from, to, words) => {
    expect(periodWords({ from, to }, 2026)).toBe(words)
  })
})

it("names a month with its year", () => {
  expect(monthTitle("2026-03")).toBe("março de 2026")
})

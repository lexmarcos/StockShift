import { describe, expect, it } from "vitest"

import {
  countDifference,
  firstComparedMonth,
  moneyDifference,
} from "./month-comparison"

/** With Intl's no-break space as a plain one. */
function words(now: number, before: number): string {
  return moneyDifference(now, before).replace(/\s/g, " ")
}

describe("firstComparedMonth", () => {
  it.each([
    ["2026-12-10", "2027-02"],
    ["2026-12-01", "2027-01"], // a whole December to look back at
    ["2026-11-30", "2027-01"],
  ])("selling since %s → %s", (firstSaleOn, month) => {
    expect(firstComparedMonth(firstSaleOn)).toBe(month)
  })
})

describe("differences", () => {
  it("says how far in money, without a verdict", () => {
    expect(words(50000, 45000)).toBe("R$ 50,00 a mais")
    expect(words(45000, 50000)).toBe("R$ 50,00 a menos")
    expect(words(-1000, 500)).toBe("R$ 15,00 a menos")
    expect(words(100, 100)).toBe("o mesmo valor")
  })

  it("says how far in sales", () => {
    expect(countDifference(12, 15)).toBe("3 a menos")
    expect(countDifference(4, 1)).toBe("3 a mais")
    expect(countDifference(2, 2)).toBe("a mesma quantidade")
  })
})

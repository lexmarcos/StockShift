import { describe, expect, it } from "vitest"

import { isOldDebtDay, latestDueOn } from "./old-debt-days"

describe("old debt days", () => {
  it("lets a deadline be up to 5 years ahead", () => {
    expect(latestDueOn("2026-12-27")).toBe("2031-12-27")
    expect(latestDueOn("2028-02-29")).toBe("2033-02-28")
  })

  it.each([
    ["2000-01-01", true],
    ["2026-12-27", true],
    ["1999-12-31", false],
    ["2026-12-28", false],
    ["2026-02-30", false],
    ["", false],
  ])("%s up to 2026-12-27: %s", (day, valid) => {
    expect(isOldDebtDay(day, "2026-12-27")).toBe(valid)
  })
})

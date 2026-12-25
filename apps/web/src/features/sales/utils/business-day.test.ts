import { describe, expect, it } from "vitest"

import {
  businessDay,
  businessDayProblem,
  businessDayRange,
  daysAgoWords,
  happenedWhen,
  recordedLater,
} from "./business-day"

const TODAY = "2026-12-25"

describe("the day she picks", () => {
  it("goes 60 days back, never ahead, like the API", () => {
    expect(businessDayRange(TODAY)).toEqual({
      earliest: "2026-10-26",
      latest: TODAY,
    })
    expect(businessDayProblem(undefined, TODAY)).toBeNull()
    expect(businessDayProblem("2026-10-26", TODAY)).toBeNull()
    expect(businessDayProblem(TODAY, TODAY)).toBeNull()
    const range = "Escolha uma data entre 26/10/2026 e 25/12/2026."
    expect(businessDayProblem("2026-10-25", TODAY)).toBe(range)
    expect(businessDayProblem("2026-12-26", TODAY)).toBe(range)
    // A cleared or half-typed date field.
    expect(businessDayProblem("", TODAY)).toBe("Escolha a data.")
    expect(businessDayProblem("0002-12-20", TODAY)).toBe(range)
  })

  it("counts as today while it is none she can use", () => {
    expect(businessDay("2026-12-20", TODAY)).toBe("2026-12-20")
    for (const day of [undefined, "", "2026-12-26"])
      expect(businessDay(day, TODAY)).toBe(TODAY)
  })

  it("says how long ago it was", () => {
    expect(daysAgoWords("2026-12-24", TODAY)).toBe("ontem")
    expect(daysAgoWords("2026-12-20", TODAY)).toBe("há 5 dias")
  })
})

describe("when it happened", () => {
  it("has the time only when recorded that day, in the company's time zone", () => {
    // 23:30 on the 24th in Fortaleza.
    const evening = "2026-12-25T02:30:00Z"
    expect(happenedWhen("2026-12-24", evening)).toBe("24/12/2026, 23:30")
    expect(recordedLater("2026-12-24", evening)).toBeNull()
    expect(happenedWhen("2026-12-20", evening)).toBe("20/12/2026")
    expect(recordedLater("2026-12-20", evening)).toBe("24/12/2026")
  })
})

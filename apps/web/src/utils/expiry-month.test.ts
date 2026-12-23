import { describe, expect, it } from "vitest"

import { entryExpiryWarning } from "./expiry"
import {
  expiryMonthText,
  formatMonthYear,
  lastDayOfMonth,
  parseMonthYear,
  tidyMonthYear,
  typeMonthYear,
} from "./expiry-month"

describe("lastDayOfMonth", () => {
  it("knows February in leap years and the 30-day months", () => {
    expect(lastDayOfMonth(2028, 2)).toBe("2028-02-29")
    expect(lastDayOfMonth(2027, 2)).toBe("2027-02-28")
    expect(lastDayOfMonth(2100, 2)).toBe("2100-02-28")
    expect(lastDayOfMonth(2000, 2)).toBe("2000-02-29")
    expect(lastDayOfMonth(2027, 4)).toBe("2027-04-30")
    expect(lastDayOfMonth(2027, 12)).toBe("2027-12-31")
  })
})

describe("parseMonthYear", () => {
  it("reads every way she may type it as the month's last day", () => {
    for (const text of [
      "0328",
      "03/28",
      "3/28",
      "03/2028",
      "032028",
      " 3/2028 ",
    ])
      expect(parseMonthYear(text)).toEqual({
        ok: true,
        expiresOn: "2028-03-31",
      })
  })

  it("takes no expiry when empty", () => {
    expect(parseMonthYear("")).toEqual({ ok: true, expiresOn: null })
  })

  it("says what's wrong", () => {
    expect(parseMonthYear("03/2")).toEqual({ ok: false, reason: "incomplete" })
    expect(parseMonthYear("328")).toEqual({ ok: false, reason: "incomplete" })
    expect(parseMonthYear("13/28")).toEqual({ ok: false, reason: "month" })
    expect(parseMonthYear("00/28")).toEqual({ ok: false, reason: "month" })
    expect(parseMonthYear("12/1999")).toEqual({ ok: false, reason: "year" })
    expect(parseMonthYear("01/2200")).toEqual({ ok: false, reason: "year" })
  })

  it("round-trips every month the API takes through its shown form", () => {
    for (let year = 2000; year <= 2199; year += 1)
      for (let month = 1; month <= 12; month += 1) {
        const day = lastDayOfMonth(year, month)
        expect(parseMonthYear(formatMonthYear(day))).toEqual({
          ok: true,
          expiresOn: day,
        })
      }
  })
})

describe("formatMonthYear", () => {
  it("shows two digits of the year, the whole year past 2099", () => {
    expect(formatMonthYear("2028-03-31")).toBe("03/28")
    expect(formatMonthYear("2128-03-31")).toBe("03/2128")
    expect(() => formatMonthYear("31/03/2028")).toThrow(/YYYY-MM-DD/)
  })
})

describe("typing on a numeric keyboard", () => {
  it("puts the slash in after the month", () => {
    expect(typeMonthYear("0")).toBe("0")
    expect(typeMonthYear("03")).toBe("03")
    expect(typeMonthYear("032")).toBe("03/2")
    expect(typeMonthYear("0328")).toBe("03/28")
    expect(typeMonthYear("032028")).toBe("03/2028")
    expect(typeMonthYear("03202899")).toBe("03/2028")
  })

  it("keeps a slash she typed and reads other separators as one", () => {
    expect(typeMonthYear("3/")).toBe("3/")
    expect(typeMonthYear("3/28")).toBe("3/28")
    expect(typeMonthYear("3.28")).toBe("3/28")
    expect(typeMonthYear("03-2028")).toBe("03/2028")
    expect(typeMonthYear("03//28")).toBe("03/28")
    expect(typeMonthYear("ab03x28")).toBe("03/28")
  })

  it("lets backspace past the slash", () => {
    // "03/" minus its last character is "03", which must not grow a slash.
    expect(typeMonthYear("03")).toBe("03")
    expect(typeMonthYear("0")).toBe("0")
  })

  it("tidies a valid month/year on leaving the field, and leaves the rest", () => {
    expect(tidyMonthYear("3/2028")).toBe("03/28")
    expect(tidyMonthYear("13/28")).toBe("13/28")
    expect(tidyMonthYear("")).toBe("")
  })
})

describe("expiry words on the entry", () => {
  it("says month/year, judged on the month's last day", () => {
    const today = "2026-12-19"
    expect(expiryMonthText("2028-03-31", today)).toBe("Validade 03/28")
    expect(expiryMonthText("2026-12-31", today)).toBe(
      "Validade 12/26 · vence em 12 dias"
    )
    expect(expiryMonthText("2026-11-30", today)).toBe(
      "Validade 11/26 · vencido"
    )
    expect(expiryMonthText("2026-12-31", "2026-12-31")).toBe(
      "Validade 12/26 · vence hoje"
    )
    expect(expiryMonthText(null, today)).toBeNull()
  })

  it("warns about the current month only from its last 30 days", () => {
    // The month's last day decides: December of this year is not expired.
    expect(entryExpiryWarning(lastDayOfMonth(2026, 12), "2026-12-19")).toBe(
      "Vence em 12 dias: pouco tempo para vender."
    )
    expect(entryExpiryWarning(lastDayOfMonth(2026, 11), "2026-12-19")).toMatch(
      /já venceu/
    )
  })
})

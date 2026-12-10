import { describe, expect, it } from "vitest"

import {
  classifyExpiry,
  companyToday,
  daysBetween,
  entryExpiryWarning,
  expiryText,
  formatDay,
} from "./expiry"

describe("companyToday", () => {
  it("is the day in Natal, not in UTC (03:00 UTC is midnight there)", () => {
    expect(companyToday(new Date("2026-12-10T02:59:59Z"))).toBe("2026-12-09")
    expect(companyToday(new Date("2026-12-10T03:00:00Z"))).toBe("2026-12-10")
    expect(companyToday(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-31")
  })
})

describe("daysBetween", () => {
  it("counts calendar days across months, years and leap days", () => {
    expect(daysBetween("2026-12-09", "2026-12-21")).toBe(12)
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1)
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2)
    expect(daysBetween("2026-12-09", "2026-12-01")).toBe(-8)
  })

  it("rejects text that isn't a date", () => {
    expect(() => daysBetween("09/12/2026", "2026-12-21")).toThrow(
      /YYYY-MM-DD, got "09\/12\/2026"/
    )
  })
})

describe("classifyExpiry", () => {
  const today = "2026-12-09"

  it("expires the day after the expiry date (the contract's < today)", () => {
    expect(classifyExpiry("2026-12-08", today)).toEqual({ kind: "expired" })
    expect(classifyExpiry("2026-12-09", today)).toEqual({
      kind: "soon",
      days: 0,
    })
  })

  it("is soon up to 60 days ahead, later after that", () => {
    expect(classifyExpiry("2027-02-07", today)).toEqual({
      kind: "soon",
      days: 60,
    })
    expect(classifyExpiry("2027-02-08", today)).toEqual({
      kind: "later",
      days: 61,
    })
    expect(classifyExpiry(null, today)).toEqual({ kind: "none" })
  })
})

describe("expiryText", () => {
  const today = "2026-12-09"

  it("puts the state in words", () => {
    expect(expiryText("2026-12-01", today)).toBe("Vencido em 01/12/2026")
    expect(expiryText("2026-12-09", today)).toBe("Vence hoje")
    expect(expiryText("2026-12-10", today)).toBe("Vence amanhã")
    expect(expiryText("2026-12-21", today)).toBe("Vence em 12 dias")
    expect(expiryText("2027-05-03", today)).toBe("Vence em 03/05/2027")
    expect(expiryText(null, today)).toBeNull()
  })

  it("formats days the Brazilian way", () => {
    expect(formatDay("2027-05-03")).toBe("03/05/2027")
  })
})

describe("entryExpiryWarning", () => {
  const today = "2026-12-09"

  it("warns about an expired lot and one with under 30 days", () => {
    expect(entryExpiryWarning("2026-12-08", today)).toMatch(/já venceu/)
    expect(entryExpiryWarning("2027-01-07", today)).toBe(
      "Vence em 29 dias: pouco tempo para vender."
    )
    expect(entryExpiryWarning("2026-12-09", today)).toBe(
      "Vence hoje: pouco tempo para vender."
    )
  })

  it("is quiet from 30 days on", () => {
    expect(entryExpiryWarning("2027-01-08", today)).toBeNull()
  })
})

import { describe, expect, it } from "vitest"

import { formatShortMoment } from "./dates"
import { reservedUntil, reservedWords } from "./reserved-unit"

describe("reservedUntil", () => {
  it("finds the instant in every shape the API says it", () => {
    const until = "2026-12-17T18:10:00Z"
    for (const detail of [
      `reserved by a payment link until ${until}`,
      `unit 7K3QX9M can't be sold: reserved by a payment link until ${until}`,
      `unit 7K3QX9M can't be written off: reserved by a payment link until ${until}`,
      `unit 7K3QX9M can't be transferred: reserved by a payment link until ${until}`,
      `unit 7K3QX9M is reserved by a payment link until ${until}`,
    ])
      expect(reservedUntil(detail)).toBe(until)
  })

  it("is null for anything else, and for an instant that isn't one", () => {
    for (const detail of [
      "already sold",
      "expired on 2026-12-01",
      "reserved by a payment link until tomorrow",
      "reserved by a payment link until 2026-99-17T18:10:00Z",
    ])
      expect(reservedUntil(detail)).toBeNull()
  })
})

describe("the instant in words", () => {
  it("is the company's local time, not UTC's", () => {
    expect(reservedWords("2026-12-17T18:10:00Z")).toBe(
      "está reservada num link de pagamento até 17/12 às 15:10"
    )
  })

  it("is the day before when UTC is already tomorrow", () => {
    expect(formatShortMoment("2026-12-18T02:10:00Z")).toBe("17/12 às 23:10")
    expect(formatShortMoment("2026-12-18T03:05:00Z")).toBe("18/12 às 00:05")
  })
})

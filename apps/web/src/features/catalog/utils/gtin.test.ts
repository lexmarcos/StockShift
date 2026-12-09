import { describe, expect, it } from "vitest"

import { seededDigits } from "@/testing/seeded-random"

import {
  GTIN_LENGTHS,
  gtinCheckDigit,
  gtinErrorMessage,
  gtinProblem,
  normalizeBarcode,
} from "./gtin"

// Real codes printed on packages (GS1 examples and a Natura EAN-13).
const KNOWN_VALID = [
  "96385074", // EAN-8
  "036000291452", // UPC-A
  "4006381333931", // EAN-13
  "7891000315507", // EAN-13 from Brazil (789)
  "10012345678902", // GTIN-14
]

describe("gtinProblem", () => {
  it.each(KNOWN_VALID)("accepts %s", (code) => {
    expect(gtinProblem(code)).toBeNull()
  })

  it.each([
    ["789100031550a", "not-digits"],
    ["", "not-digits"],
    ["1234567", "length"],
    ["123456789", "length"],
    ["123456789012345", "length"],
    ["4006381333932", "check-digit"],
  ])("rejects %s (%s)", (code, problem) => {
    expect(gtinProblem(code)).toBe(problem)
  })

  // Property: for every length and many random bodies, body + its check
  // digit validates, and changing any single digit breaks it (GS1's check
  // digit catches every single-digit error).
  it.each(GTIN_LENGTHS)("round-trips random %i-digit codes", (length) => {
    const bodies = seededDigits(length - 1, 200, length)
    for (const body of bodies) {
      const code = `${body}${gtinCheckDigit(body)}`
      expect(gtinProblem(code), code).toBeNull()
      for (let at = 0; at < code.length; at += 1) {
        const original = Number(code[at])
        const changed = `${code.slice(0, at)}${(original + 1 + (at % 9)) % 10}${code.slice(at + 1)}`
        expect(gtinProblem(changed), `${code} → ${changed}`).toBe("check-digit")
      }
    }
  })
})

describe("gtinCheckDigit", () => {
  it("refuses a body with something other than digits", () => {
    expect(() => gtinCheckDigit("12a")).toThrow(
      'expected digits only, got "12a"'
    )
  })
})

describe("normalizeBarcode", () => {
  it("drops spaces and dashes people type or paste", () => {
    expect(normalizeBarcode(" 7891000-315507 ")).toBe("7891000315507")
  })
})

describe("gtinErrorMessage", () => {
  it("tells how to fix each problem, in pt-BR", () => {
    expect(gtinErrorMessage("check-digit")).toBe(
      "Este código de barras não confere. Confira os números na embalagem."
    )
    expect(gtinErrorMessage("length")).toMatch(/8, 12, 13 ou 14 números/)
  })
})

import { describe, expect, it } from "vitest"

import { seededDigits } from "@/testing/seeded-random"

import {
  GTIN_LENGTHS,
  gtin14,
  gtinCheckDigit,
  gtinProblem,
  isValidGtin,
  normalizeBarcode,
} from "./gtin"

// Property-style: many generated GTINs from a seeded generator, so a failure
// reproduces with the same numbers.
function digitsGenerator(seed: number) {
  let state = seed
  const nextDigit = () => {
    // Park–Miller LCG: deterministic, good enough to spread digits.
    state = (state * 48271) % 2147483647
    return state % 10
  }
  return (length: number) =>
    Array.from({ length }, () => String(nextDigit())).join("")
}

const LENGTHS = [8, 12, 13, 14]
const SAMPLES = 250

function sampleGtins(): string[] {
  const digits = digitsGenerator(20261209)
  return LENGTHS.flatMap((length) =>
    Array.from({ length: SAMPLES }, () => {
      const body = digits(length - 1)
      return body + String(gtinCheckDigit(body))
    })
  )
}

describe("GTIN check digits", () => {
  it("knows real codes", () => {
    expect(isValidGtin("7891234567895")).toBe(true) // EAN-13, Brazil prefix
    expect(isValidGtin("4006381333931")).toBe(true) // EAN-13
    expect(isValidGtin("96385074")).toBe(true) // EAN-8
    expect(isValidGtin("036000291452")).toBe(true) // UPC-A
    expect(isValidGtin("10012345678902")).toBe(true) // GTIN-14
  })

  it("accepts every code built with its own check digit", () => {
    for (const gtin of sampleGtins()) {
      expect(isValidGtin(gtin), gtin).toBe(true)
    }
  })

  it("rejects any code with one digit changed (a misread bar)", () => {
    for (const gtin of sampleGtins().slice(0, 200)) {
      for (let position = 0; position < gtin.length; position++) {
        const original = Number(gtin[position])
        const changed = (original + 1 + (position % 9)) % 10
        const wrong = `${gtin.slice(0, position)}${changed}${gtin.slice(position + 1)}`
        expect(isValidGtin(wrong), `${gtin} → ${wrong}`).toBe(false)
      }
    }
  })

  it.each([
    "",
    "7891234",
    "789123456789",
    "78912345678951",
    "7891234567a95",
    " 7891234567895",
    "789123456789512",
  ])("rejects %j (wrong length or not digits)", (code) => {
    expect(isValidGtin(code)).toBe(false)
  })

  it("refuses to compute a check digit for non-digits, naming the input", () => {
    expect(() => gtinCheckDigit("78912x")).toThrow('"78912x"')
  })
})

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
    [" 7891000315507", "not-digits"],
    ["1234567", "length"],
    ["123456789", "length"],
    ["123456789012345", "length"],
    ["4006381333932", "check-digit"],
  ])("rejects %j (%s)", (code, problem) => {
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

describe("normalizeBarcode", () => {
  it("drops spaces and dashes people type or paste", () => {
    expect(normalizeBarcode(" 7891000-315507 ")).toBe("7891000315507")
  })
})

describe("gtin14", () => {
  it("gives a UPC-A and its EAN-13 spelling the same identity", () => {
    expect(gtin14("036000291452")).toBe("00036000291452")
    expect(gtin14("0036000291452")).toBe(gtin14("036000291452"))
    expect(gtin14("10012345678902")).toBe("10012345678902")
  })

  // Property: padding keeps validity (a leading zero weighs nothing in the
  // check digit), so every spelling of a valid code is a valid GTIN-14.
  it("keeps every valid code valid", () => {
    for (const length of GTIN_LENGTHS) {
      for (const body of seededDigits(length - 1, 50, length + 100)) {
        const code = `${body}${gtinCheckDigit(body)}`
        expect(isValidGtin(gtin14(code)), code).toBe(true)
      }
    }
  })
})

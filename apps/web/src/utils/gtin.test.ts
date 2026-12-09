import { describe, expect, it } from "vitest"

import { gtinCheckDigit, isValidGtin } from "./gtin"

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

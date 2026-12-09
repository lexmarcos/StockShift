import { describe, expect, it } from "vitest"

import { fakeUnitCode } from "@/testing/fake-inventory-rules"
import { seededRandom } from "@/testing/seeded-random"

import {
  isValidUnitCode,
  readUnitLabel,
  UNIT_CODE_ALPHABET,
  unitCheckChar,
} from "./unit-code"

/** 300 codes made by the fake's independent implementation. */
const CODES = Array.from({ length: 300 }, (_, index) =>
  fakeUnitCode(seededRandom(index + 1))
)

function replaceAt(code: string, index: number, char: string): string {
  return code.slice(0, index) + char + code.slice(index + 1)
}

describe("unit codes", () => {
  it("has 31 characters without look-alikes", () => {
    expect(UNIT_CODE_ALPHABET).toHaveLength(31)
    for (const char of "01OIL") expect(UNIT_CODE_ALPHABET).not.toContain(char)
    expect(new Set(UNIT_CODE_ALPHABET).size).toBe(31)
  })

  it("agrees with the fake API on every code it makes", () => {
    for (const code of CODES) {
      expect(unitCheckChar(code.slice(0, 6))).toBe(code.charAt(6))
      expect(isValidUnitCode(code)).toBe(true)
    }
  })

  it("catches every single wrong character", () => {
    for (const code of CODES.slice(0, 40)) {
      for (let index = 0; index < 7; index += 1) {
        for (const char of UNIT_CODE_ALPHABET) {
          if (char === code.charAt(index)) continue
          expect(isValidUnitCode(replaceAt(code, index, char))).toBe(false)
        }
      }
    }
  })

  it("catches every swap of two different neighbours", () => {
    for (const code of CODES) {
      for (let index = 0; index < 6; index += 1) {
        const a = code.charAt(index)
        const b = code.charAt(index + 1)
        if (a === b) continue
        const swapped = replaceAt(replaceAt(code, index, b), index + 1, a)
        expect(isValidUnitCode(swapped)).toBe(false)
      }
    }
  })

  it("refuses the wrong length and characters outside the alphabet", () => {
    const [code = ""] = CODES
    expect(isValidUnitCode(code.slice(0, 6))).toBe(false)
    expect(isValidUnitCode(`${code}2`)).toBe(false)
    expect(isValidUnitCode(replaceAt(code, 2, "O"))).toBe(false)
    expect(() => unitCheckChar("ABC")).toThrow(/expected 6 characters/)
    expect(() => unitCheckChar("ABCDE0")).toThrow(/"0"/)
  })
})

describe("readUnitLabel", () => {
  const [code = ""] = CODES

  it("reads our QR payload and the bare code, ignoring case and spaces", () => {
    expect(readUnitLabel(`SS1:${code}`)).toEqual({ kind: "unit", code })
    expect(readUnitLabel(code)).toEqual({ kind: "unit", code })
    expect(readUnitLabel(` ss1:${code.toLowerCase()} `)).toEqual({
      kind: "unit",
      code,
    })
    expect(readUnitLabel(`${code.slice(0, 3)} ${code.slice(3)}`)).toEqual({
      kind: "unit",
      code,
    })
  })

  it("says a label of ours with a wrong check character is mistyped", () => {
    const typo = replaceAt(code, 0, code.charAt(0) === "2" ? "3" : "2")
    expect(readUnitLabel(`SS1:${typo}`)).toEqual({
      kind: "mistyped",
      code: typo,
    })
    expect(readUnitLabel(typo)).toEqual({ kind: "mistyped", code: typo })
    expect(readUnitLabel("SS1:ABC")).toEqual({ kind: "mistyped", code: "ABC" })
  })

  it("tells other QR codes apart", () => {
    expect(readUnitLabel("https://www.natura.com.br")).toEqual({
      kind: "foreign",
    })
    expect(readUnitLabel("7891000315507")).toEqual({ kind: "foreign" })
    expect(readUnitLabel("SS2:" + code)).toEqual({ kind: "foreign" })
  })
})

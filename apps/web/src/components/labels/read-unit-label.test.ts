import { describe, expect, it } from "vitest"

import {
  UNIT_CODE_ALPHABET,
  withCheckCharacter,
} from "@/components/labels/unit-code"
import { fakeUnitCode, parseUnitCode } from "@/testing/fake-inventory-rules"
import { seededRandom } from "@/testing/seeded-random"

import { readUnitLabel } from "./read-unit-label"

/** 200 valid codes from seeded random bodies. */
const CODES = Array.from({ length: 200 }, (_, seed) => {
  const next = seededRandom(seed + 1)
  const body = Array.from({ length: 6 }, () =>
    UNIT_CODE_ALPHABET.charAt(Math.floor(next() * 31))
  ).join("")
  return withCheckCharacter(body)
})

function replaceAt(code: string, index: number, char: string): string {
  return code.slice(0, index) + char + code.slice(index + 1)
}

describe("readUnitLabel", () => {
  it("reads the API's own example code, bare or as our QR payload", () => {
    expect(readUnitLabel("SS1:7K3QX9M")).toEqual({
      kind: "unit",
      code: "7K3QX9M",
    })
    expect(readUnitLabel(" ss1:7k3 qx9m ")).toEqual({
      kind: "unit",
      code: "7K3QX9M",
    })
    expect(readUnitLabel("7K3QX9A")).toEqual({
      kind: "mistyped",
      code: "7K3QX9A",
    })
  })

  it("reads every valid code, with or without the prefix", () => {
    for (const code of CODES) {
      expect(readUnitLabel(code)).toEqual({ kind: "unit", code })
      expect(readUnitLabel(`SS1:${code}`)).toEqual({ kind: "unit", code })
    }
  })

  it("calls any single wrong character mistyped, never another unit", () => {
    for (const code of CODES.slice(0, 30)) {
      for (let index = 0; index < 7; index += 1) {
        for (const char of UNIT_CODE_ALPHABET) {
          if (char === code.charAt(index)) continue
          expect(readUnitLabel(replaceAt(code, index, char)).kind).toBe(
            "mistyped"
          )
        }
      }
    }
  })

  it("calls a swap of two different neighbours mistyped", () => {
    for (const code of CODES) {
      for (let index = 0; index < 6; index += 1) {
        const [a, b] = [code.charAt(index), code.charAt(index + 1)]
        if (a === b) continue
        const swapped = replaceAt(replaceAt(code, index, b), index + 1, a)
        expect(readUnitLabel(swapped).kind).toBe("mistyped")
      }
    }
  })

  it("tells other QR codes and barcodes apart", () => {
    expect(readUnitLabel("https://www.natura.com.br")).toEqual({
      kind: "foreign",
    })
    expect(readUnitLabel("7891000315507")).toEqual({ kind: "foreign" })
    expect(readUnitLabel("SS2:7K3QX9M")).toEqual({ kind: "foreign" })
    expect(readUnitLabel("SS1:ABC")).toEqual({ kind: "mistyped", code: "ABC" })
  })

  it("agrees with FakeInventoryApi's own check (written apart)", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const code = fakeUnitCode(seededRandom(seed))
      expect(readUnitLabel(code)).toEqual({ kind: "unit", code })
    }
    for (const code of CODES)
      expect(parseUnitCode(` ss1:${code.toLowerCase()} `)).toEqual({
        ok: true,
        code,
      })
    expect(parseUnitCode("7K3QX9A")).toEqual({
      ok: false,
      detail:
        'unit code "7K3QX9A" has a wrong check character: a character was mistyped or swapped',
    })
  })
})

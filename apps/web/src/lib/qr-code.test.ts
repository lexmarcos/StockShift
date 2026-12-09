import { describe, expect, it } from "vitest"

import { encodeQr, type QrSymbol } from "@/lib/qr-code"

// The error correction level is read back from the symbol itself (its
// format information, ISO 18004 §7.9), not from the wrapper's settings: a
// lower level would still decode on a clean print, so only this sees it.

const LEVEL_BITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 } as const
const FORMAT_MASK = 0b101010000010010
const BCH_GENERATOR = 0b10100110111

function formatWord(levelBits: number, mask: number): number {
  const data = (levelBits << 3) | mask
  let remainder = data << 10
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((remainder >> bit) & 1) remainder ^= BCH_GENERATOR << (bit - 10)
  }
  return ((data << 10) | remainder) ^ FORMAT_MASK
}

/** The 15 format bits beside the top-left finder pattern, bit 0 first. */
function readFormatWord(symbol: QrSymbol): number {
  const cells: [number, number][] = [
    ...[0, 1, 2, 3, 4, 5].map((y): [number, number] => [8, y]),
    [8, 7],
    [8, 8],
    [7, 8],
    ...[5, 4, 3, 2, 1, 0].map((x): [number, number] => [x, 8]),
  ]
  return cells.reduce(
    (word, [x, y], bit) => word | (Number(symbol.isDark(x, y)) << bit),
    0
  )
}

function levelOf(symbol: QrSymbol): string {
  const word = readFormatWord(symbol)
  for (const [level, bits] of Object.entries(LEVEL_BITS)) {
    for (let mask = 0; mask < 8; mask += 1) {
      if (formatWord(bits, mask) === word) return level
    }
  }
  throw new Error(`format word ${word.toString(2)} is not a valid QR format`)
}

describe("encodeQr", () => {
  it("fits a unit payload in version 1 (21 × 21 modules)", () => {
    expect(encodeQr("SS1:7K3QX9A").size).toBe(21)
  })

  it.each(["SS1:7K3QX9A", "SS1:2345678", "SS1:ZZZZZZZ"])(
    "encodes %s at error correction Q",
    (payload) => {
      expect(levelOf(encodeQr(payload))).toBe("Q")
    }
  )

  it("reads its own format bits (the check above can tell levels apart)", () => {
    expect(formatWord(LEVEL_BITS.M, 5)).not.toBe(formatWord(LEVEL_BITS.Q, 5))
    expect(readFormatWord(encodeQr("SS1:7K3QX9A"))).toBeGreaterThan(0)
  })

  it("draws the finder pattern's dark corner", () => {
    const symbol = encodeQr("SS1:7K3QX9A")

    expect(symbol.isDark(0, 0)).toBe(true)
    expect(symbol.isDark(7, 7)).toBe(false)
  })
})

import { describe, expect, it } from "vitest"

import {
  formatNetContent,
  MAX_NET_CONTENT_TENTHS,
  netContentText,
  parseNetContentTenths,
  typedUnit,
} from "./net-content"

describe("parseNetContentTenths", () => {
  it.each([
    ["", null],
    ["  ", null],
    ["0,1", 1],
    ["3,5", 35],
    ["3.5", 35],
    ["7,50", 75],
    ["100", 1000],
    [" 100 ", 1000],
    ["1.000", 10_000],
    ["1.000,5", 10_005],
    ["100.000", MAX_NET_CONTENT_TENTHS],
    ["100000", MAX_NET_CONTENT_TENTHS],
    ["100000,0", MAX_NET_CONTENT_TENTHS],
  ])("reads %j as %j tenths", (raw, tenths) => {
    expect(parseNetContentTenths(raw)).toEqual({ ok: true, tenths })
  })

  it.each([
    "0",
    "0,0",
    "0,04",
    "3,25",
    "3,",
    ",5",
    "100.000,1",
    "100001",
    "10.00.000",
    "-1",
    "abc",
    "100 ml",
  ])("refuses %j", (raw) => {
    expect(parseNetContentTenths(raw)).toEqual({
      ok: false,
      message: "Informe até uma casa decimal, de 0,1 a 100.000.",
    })
  })
})

describe("typedUnit", () => {
  it.each([
    ["100 ml", "100", "ml"],
    ["3,5g", "3,5", "g"],
    ["50 ML", "50", "ml"],
    ["7,5 G ", "7,5", "g"],
  ] as const)("splits %j", (raw, text, unit) => {
    expect(typedUnit(raw)).toEqual({ text, unit })
  })

  it.each(["100", "100 m", "ml", "g", "100 kg", "100 mlx"])(
    "leaves %j alone",
    (raw) => {
      expect(typedUnit(raw)).toBeNull()
    }
  )
})

describe("formatNetContent", () => {
  it.each([
    [35, "g", "3,5 g"],
    [1000, "ml", "100 ml"],
    [1, "g", "0,1 g"],
    [10_000, "ml", "1.000 ml"],
    [MAX_NET_CONTENT_TENTHS, "ml", "100.000 ml"],
  ] as const)("shows %d tenths of %s as %j", (tenths, unit, text) => {
    expect(formatNetContent({ amount_tenths: tenths, unit })).toBe(
      text.replace(" ", "\u00a0")
    )
  })

  it("gives the form text that reads back to the same tenths", () => {
    for (const tenths of [1, 35, 1000, 10_005, MAX_NET_CONTENT_TENTHS]) {
      const text = netContentText(tenths)
      expect(text).not.toMatch(/,0$/)
      expect(parseNetContentTenths(text)).toEqual({ ok: true, tenths })
    }
  })
})

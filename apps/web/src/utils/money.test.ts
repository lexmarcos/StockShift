import { describe, expect, it } from "vitest"

import { seededIntegers } from "@/testing/seeded-random"

import {
  formatAmount,
  formatBrl,
  formatPriceRange,
  formatSignedBrl,
  MAX_PRICE_CENTS,
  moneyErrorMessage,
  parseBrlToCents,
} from "./money"

// Intl puts a no-break space (U+00A0) between "R$" and the amount.
const NBSP = " "

describe("formatBrl", () => {
  it.each([
    [0, `R$${NBSP}0,00`],
    [5, `R$${NBSP}0,05`],
    [3990, `R$${NBSP}39,90`],
    [123456, `R$${NBSP}1.234,56`],
  ])("%i cents → %s", (cents, text) => {
    expect(formatBrl(cents)).toBe(text)
  })

  it("refuses fractions of a cent and negatives", () => {
    expect(() => formatBrl(1.5)).toThrow("expected whole cents ≥ 0, got 1.5")
    expect(() => formatBrl(-1)).toThrow("got -1")
  })
})

describe("formatSignedBrl", () => {
  it.each([
    [-470, `-R$${NBSP}4,70`],
    [0, `R$${NBSP}0,00`],
    [470, `R$${NBSP}4,70`],
  ])("%i cents → %s", (cents, text) => {
    expect(formatSignedBrl(cents)).toBe(text)
  })
})

describe("formatPriceRange", () => {
  it("shows one price when every variant costs the same", () => {
    expect(formatPriceRange(2990, 2990)).toBe(`R$${NBSP}29,90`)
  })

  it("shows the range otherwise, breakable only before the second price", () => {
    expect(formatPriceRange(2990, 4990)).toBe(
      `R$${NBSP}29,90${NBSP}a R$${NBSP}49,90`
    )
  })
})

describe("parseBrlToCents", () => {
  it.each([
    ["39,90", 3990],
    ["39.90", 3990],
    ["39,9", 3990],
    ["39.9", 3990],
    ["39", 3900],
    ["39,", 3900],
    [",5", 50],
    ["0,29", 29],
    ["0,07", 7],
    ["1.234,56", 123456],
    ["1.234", 123400],
    ["12.345,00", 1234500],
    ["R$ 39,90", 3990],
    [`R$${NBSP}39,90`, 3990],
    [" 39,90 ", 3990],
    ["0", 0],
    ["999.999,99", MAX_PRICE_CENTS],
  ])("%s → %i cents", (text, cents) => {
    expect(parseBrlToCents(text)).toEqual({ ok: true, cents })
  })

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["R$", "empty"],
    ["abc", "invalid"],
    ["-5", "invalid"],
    ["1e3", "invalid"],
    [".", "invalid"],
    ["1,2,3", "invalid"],
    ["1,234.56", "invalid"],
    ["39,999", "decimals"],
    ["1.000.000,00", "too-large"],
    ["99999999999999999999", "too-large"],
  ])("%s → %s", (text, reason) => {
    expect(parseBrlToCents(text)).toEqual({ ok: false, reason })
  })

  // Property: whatever the screen shows (field or label) reads back as the
  // same cents, for random prices across the whole range.
  it("reads back every price it formats", () => {
    const prices = [0, 1, 10, 99, 100, MAX_PRICE_CENTS]
    prices.push(...seededIntegers(MAX_PRICE_CENTS, 2000, 39))
    for (const cents of prices) {
      expect(parseBrlToCents(formatAmount(cents)), formatAmount(cents)).toEqual(
        { ok: true, cents }
      )
      expect(parseBrlToCents(formatBrl(cents))).toEqual({ ok: true, cents })
    }
  })
})

describe("moneyErrorMessage", () => {
  it("says how to type a price", () => {
    expect(moneyErrorMessage("invalid")).toBe(
      "Preço inválido. Use só números, como 39,90."
    )
  })
})

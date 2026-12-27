import { describe, expect, it } from "vitest"

import { discountCents, discountOf } from "@/testing/fake-sales-rules"
import { seededRandom } from "@/testing/seeded-random"

import {
  PAYMENT_WORDS,
  percentBasisPoints,
  percentOf,
  REFUND_WORDS,
  resolveDiscount,
  rowsCents,
  settleRows,
  UNCHOSEN_ROW,
} from "./sale-money"

describe("percentBasisPoints", () => {
  it.each([
    ["10", 1000],
    ["12,5", 1250],
    ["12.5", 1250],
    ["0,29", 29],
    ["100", 10_000],
    ["7 %", 700],
  ])("reads %s as %i basis points", (text, points) => {
    expect(percentBasisPoints(text)).toBe(points)
  })

  it("is null when blank and undefined for what the API refuses", () => {
    expect(percentBasisPoints("  ")).toBeNull()
    for (const text of ["100,01", "12,345", "-5", "abc", "1.000"])
      expect(percentBasisPoints(text), text).toBeUndefined()
  })
})

describe("percentOf", () => {
  it("rounds half up to the cent, like the API", () => {
    expect(percentOf(15_995, 1000)).toBe(1600)
    expect(percentOf(5, 1000)).toBe(1)
    expect(percentOf(4, 1000)).toBe(0)
    expect(percentOf(13_980, 10_000)).toBe(13_980)
  })

  it("agrees with the fake API's own arithmetic on seeded sales", () => {
    const random = seededRandom(11)
    for (let run = 0; run < 500; run += 1) {
      const subtotal = Math.floor(random() * 2_000_000)
      const points = Math.floor(random() * 10_001)
      const fake = discountOf({ percent: points / 100 })
      if ("problem" in fake) throw new Error(fake.problem)
      expect(percentOf(subtotal, points)).toBe(discountCents(fake, subtotal))
    }
  })
})

describe("resolveDiscount", () => {
  it("sends nothing for no discount", () => {
    expect(resolveDiscount({ kind: "cents", text: "" }, 5000)).toEqual({
      ok: true,
      cents: 0,
      request: null,
    })
    expect(resolveDiscount({ kind: "percent", text: "0" }, 5000)).toEqual({
      ok: true,
      cents: 0,
      request: null,
    })
  })

  it("sends cents or the percent the API resolves itself", () => {
    expect(resolveDiscount({ kind: "cents", text: "9,80" }, 25_980)).toEqual({
      ok: true,
      cents: 980,
      request: { cents: 980 },
    })
    expect(resolveDiscount({ kind: "percent", text: "12,5" }, 10_000)).toEqual({
      ok: true,
      cents: 1250,
      request: { percent: 12.5 },
    })
  })

  it("refuses a discount over the subtotal or that doesn't read", () => {
    expect(resolveDiscount({ kind: "cents", text: "60" }, 5000)).toEqual({
      ok: false,
      message:
        "O desconto passa do subtotal (R$\u00a050,00). Diminua o desconto.",
    })
    expect(resolveDiscount({ kind: "percent", text: "120" }, 5000).ok).toBe(
      false
    )
    expect(resolveDiscount({ kind: "cents", text: "abc" }, 5000).ok).toBe(false)
  })
})

describe("settleRows", () => {
  it("sends one row covering the target, whatever it says", () => {
    expect(
      settleRows([{ method: "pix", amount: "1,00" }], 15_990, PAYMENT_WORDS)
    ).toEqual({ ok: true, rows: [{ method: "pix", amount_cents: 15_990 }] })
  })

  it("sends no rows for a target of 0", () => {
    expect(
      settleRows([{ method: "pix", amount: "" }], 0, PAYMENT_WORDS)
    ).toEqual({ ok: true, rows: [] })
  })

  it("needs the method of every row, but not of a target of 0", () => {
    const refused = { ok: false, message: "Escolha a forma de pagamento." }
    expect(settleRows([UNCHOSEN_ROW], 5000, PAYMENT_WORDS)).toEqual(refused)
    const split = [
      { method: "cash" as const, amount: "20" },
      { method: null, amount: "30" },
    ]
    expect(settleRows(split, 5000, PAYMENT_WORDS)).toEqual(refused)
    expect(settleRows([UNCHOSEN_ROW], 0, PAYMENT_WORDS)).toEqual({
      ok: true,
      rows: [],
    })
  })

  it("needs split rows to close the target exactly", () => {
    const rows = [
      { method: "cash" as const, amount: "50" },
      { method: "pix" as const, amount: "40" },
    ]
    expect(settleRows(rows, 10_000, PAYMENT_WORDS)).toEqual({
      ok: false,
      message: "Falta R$\u00a010,00 para completar o total.",
    })
    expect(settleRows(rows, 8000, REFUND_WORDS)).toEqual({
      ok: false,
      message:
        "A devolução passa do que foi recebido em R$\u00a010,00. Corrija um valor.",
    })
    expect(settleRows(rows, 9000, PAYMENT_WORDS)).toEqual({
      ok: true,
      rows: [
        { method: "cash", amount_cents: 5000 },
        { method: "pix", amount_cents: 4000 },
      ],
    })
  })

  it("asks for every split row's amount", () => {
    const rows = [
      { method: "cash" as const, amount: "90" },
      { method: "pix" as const, amount: "" },
    ]
    expect(rowsCents(rows)).toBe(9000)
    expect(settleRows(rows, 9000, PAYMENT_WORDS)).toEqual({
      ok: false,
      message: "Informe o valor de cada forma de pagamento.",
    })
  })
})

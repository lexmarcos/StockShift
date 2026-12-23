import { describe, expect, it } from "vitest"

import type { PrintableLabel } from "@/components/labels/label-design"
import type { LabelPair } from "@/components/labels/label-halves"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import {
  pairUnits,
  printsHalves,
  rollLabels,
  unitsOnLabels,
} from "@/components/labels/roll-pairs"
import type { SheetRequest } from "@/components/labels/sheet-plan"

function unit(code: string, line: string, more: Partial<PrintableLabel> = {}) {
  return {
    code,
    productName: "Kaiak",
    variantLabel: "25 ml",
    lotCode: "KA77",
    expiresOn: "2027-03-31",
    pairGroup: line,
    ...more,
  } satisfies PrintableLabel
}

/** Pairs as "A+B" / "C+_" (blank right half), to read at a glance. */
function shape(pairs: readonly LabelPair[]): string[] {
  return pairs.map((pair) => `${pair.left.code}+${pair.right?.code ?? "_"}`)
}

const A = ["A1", "A2", "A3", "A4", "A5"].map((code) => unit(code, "line-0"))
const B = ["B1", "B2", "B3"].map((code) =>
  unit(code, "line-1", { productName: "Sabonete", variantLabel: null })
)

describe("pairUnits", () => {
  it("pairs an even line two by two, left = the earlier unit", () => {
    expect(shape(pairUnits(A.slice(0, 4)))).toEqual(["A1+A2", "A3+A4"])
  })

  it("leaves the odd unit of each line alone with a blank right half", () => {
    expect(shape(pairUnits([...A, ...B]))).toEqual([
      "A1+A2",
      "A3+A4",
      "A5+_",
      "B1+B2",
      "B3+_",
    ])
  })

  it("never pairs across lines, even of the same product, lot and expiry", () => {
    const pairs = pairUnits([unit("A1", "line-0"), unit("C1", "line-1")])

    expect(shape(pairs)).toEqual(["A1+_", "C1+_"])
  })

  it.each([
    ["product", { productName: "Malbec" }],
    ["variation", { variantLabel: "100 ml" }],
    ["lot", { lotCode: "KA78" }],
    ["expiry", { expiresOn: "2027-04-30" }],
  ])("never pairs two units of another %s", (_, other) => {
    const pairs = pairUnits([unit("X1", "line-0"), unit("X2", "line-0", other)])

    expect(shape(pairs)).toEqual(["X1+_", "X2+_"])
  })

  it("prints a single unit as one half and a blank half", () => {
    expect(shape(pairUnits([unit("Z1", "line-0")]))).toEqual(["Z1+_"])
    expect(pairUnits([])).toEqual([])
  })

  it("treats units without a line (a unit's own page) like one line", () => {
    const loose: PrintableLabel[] = [
      { code: "L1", productName: "Kaiak", expiresOn: "2027-03-31" },
      { code: "L2", productName: "Kaiak", expiresOn: "2027-03-31" },
    ]

    expect(shape(pairUnits(loose))).toEqual(["L1+L2"])
  })

  it("never prints a code twice unless copies asked for it", () => {
    for (const count of [1, 2, 3, 5, 7]) {
      const codes = pairUnits(A.slice(0, count)).flatMap((pair) =>
        [pair.left, pair.right].flatMap((label) => (label ? [label.code] : []))
      )

      expect(codes).toEqual(A.slice(0, count).map((label) => label.code))
    }
  })
})

describe("rollLabels", () => {
  const halves: SheetRequest = {
    labels: [...A.slice(0, 3), ...B.slice(0, 1)],
    layout: LABEL_LAYOUTS["niimbot-d110-12x40"],
    skip: 0,
    copies: 1,
    twoPerLabel: true,
  }

  it("applies copies first, then pairs (a unit's copies share a label)", () => {
    expect(shape(rollLabels({ ...halves, copies: 2 }))).toEqual([
      "A1+A1",
      "A2+A2",
      "A3+A3",
      "B1+B1",
    ])
    expect(shape(rollLabels({ ...halves, copies: 3 }))).toEqual([
      "A1+A1",
      "A1+A2",
      "A2+A2",
      "A3+A3",
      "A3+_",
      "B1+B1",
      "B1+_",
    ])
  })

  it("prints one unit per label when the company didn't choose halves", () => {
    expect(shape(rollLabels({ ...halves, twoPerLabel: false }))).toEqual([
      "A1+_",
      "A2+_",
      "A3+_",
      "B1+_",
    ])
  })

  it("prints halves only on a layout that has them", () => {
    const sheet = { ...halves, layout: LABEL_LAYOUTS["pimaco-a4249"] }
    const thermal = { ...halves, layout: LABEL_LAYOUTS["thermal-40x25"] }

    expect(printsHalves(halves)).toBe(true)
    expect(printsHalves(sheet)).toBe(false)
    expect(printsHalves(thermal)).toBe(false)
    expect(shape(rollLabels(thermal))).toEqual(["A1+_", "A2+_", "A3+_", "B1+_"])
  })
})

describe("unitsOnLabels", () => {
  it("counts the units on the first labels, blank halves not counted", () => {
    const pairs = pairUnits([...A, ...B])

    expect([0, 1, 2, 3, 4, 5].map((n) => unitsOnLabels(pairs, n))).toEqual([
      0, 2, 4, 5, 7, 8,
    ])
  })
})

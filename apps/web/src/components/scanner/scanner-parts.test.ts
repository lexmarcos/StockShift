import { afterEach, describe, expect, it, vi } from "vitest"

import { FakeMediaStreamTrack } from "@/testing/fake-camera"

import { browserCamera, cameraProblemOf, hasTorch } from "./camera"
import { DuplicateFilter } from "./duplicate-filter"
import { readManualCode } from "./manual-code"

const ALL = ["qr_code", "ean_13", "ean_8", "upc_a"] as const

describe("readManualCode", () => {
  it.each([
    ["7891234567895", { format: "ean_13", value: "7891234567895" }],
    [" 789 1234 567895 ", { format: "ean_13", value: "7891234567895" }],
    ["96385074", { format: "ean_8", value: "96385074" }],
    ["036000291452", { format: "upc_a", value: "036000291452" }],
    // Typed as printed under some UPC-A bars: the same value a scan gives.
    ["0036000291452", { format: "upc_a", value: "036000291452" }],
    ["SS-7K3QX9", { format: "qr_code", value: "SS-7K3QX9" }],
  ])("reads %j", (typed, expected) => {
    expect(readManualCode(typed, ALL)).toEqual(expected)
  })

  it("accepts a UPC-A where EAN-13 is asked for", () => {
    expect(readManualCode("036000291452", ["ean_13"])).toEqual({
      format: "upc_a",
      value: "036000291452",
    })
  })

  it("catches a typo in a barcode's digits", () => {
    const read = readManualCode("7891234567894", ALL)

    expect("error" in read && read.error).toContain("Código de barras inválido")
  })

  it("asks for a code when nothing was typed", () => {
    expect(readManualCode("   ", ALL)).toEqual({ error: "Digite o código." })
  })

  it.each([
    ["7891234567895", "Este é o código de barras do produto."],
    ["7891234567894", "Este é o código de barras do produto."],
    ["7K3QX", "O código da etiqueta tem 7 letras e números"],
  ])(
    "where only labels are taken, says what is wrong with %j",
    (typed, why) => {
      const read = readManualCode(typed, ["qr_code"])

      expect("error" in read && read.error).toContain(why)
    }
  )

  // The second has a wrong check character: the screen says which code.
  it.each(["7k3qx9m", "7K3QX9A"])(
    "takes %j as a label's code where only labels are taken",
    (value) => {
      expect(readManualCode(value, ["qr_code"])).toEqual({
        format: "qr_code",
        value,
      })
    }
  )

  it("refuses a kind of code the screen doesn't accept", () => {
    expect(readManualCode("SS-7K3QX9", ["ean_13"])).toEqual({
      error: "Este tipo de código não serve aqui.",
    })
  })
})

describe("DuplicateFilter", () => {
  it("lets a code through once while it stays in view", () => {
    const filter = new DuplicateFilter(2000)

    expect(filter.isNew("a", 0)).toBe(true)
    expect(filter.isNew("a", 1500)).toBe(false)
    expect(filter.isNew("a", 3000)).toBe(false) // seen at 1500: still in view
    expect(filter.isNew("b", 3000)).toBe(true)
    expect(filter.isNew("a", 5000)).toBe(true) // gone for 2 s
  })
})

describe("cameraProblemOf", () => {
  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "no-camera"],
    ["OverconstrainedError", "no-camera"],
    ["NotReadableError", "busy"],
    ["SomethingNew", "busy"],
  ])("maps %s to %s", (name, problem) => {
    expect(cameraProblemOf(new DOMException("x", name))).toBe(problem)
  })

  it("treats a non-error as the camera failing", () => {
    expect(cameraProblemOf("boom")).toBe("busy")
  })
})

describe("hasTorch", () => {
  it("is true only for a camera that reports a flashlight", () => {
    expect(hasTorch(new FakeMediaStreamTrack({ torch: true }))).toBe(true)
    expect(hasTorch(new FakeMediaStreamTrack())).toBe(false)
    expect(hasTorch(undefined)).toBe(false)
  })
})

describe("browserCamera", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("says the camera needs a secure page on plain HTTP", () => {
    vi.stubGlobal("isSecureContext", false)

    expect(browserCamera()).toBe("insecure")
  })

  it("reports no camera where the browser has no mediaDevices", () => {
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("navigator", { mediaDevices: undefined })

    expect(browserCamera()).toBe("no-camera")
  })
})

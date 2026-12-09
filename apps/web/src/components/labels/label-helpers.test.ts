import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  rememberedLayoutId,
  rememberLayoutId,
} from "@/components/labels/layout-memory"
import { browserPdfDelivery } from "@/components/labels/pdf-delivery"
import {
  groupUnitCode,
  isUnitCode,
  unitQrPayload,
  UNIT_CODE_ALPHABET,
  withCheckCharacter,
} from "@/components/labels/unit-code"
import { parseWholeNumber } from "@/components/labels/use-label-options"
import unused, { Canvg } from "@/lib/jspdf-unused-modules"
import { seededRandom } from "@/testing/seeded-random"

describe("unit codes", () => {
  // The API's own example (crates/inventory/domain/src/code.rs).
  it("accepts 7 alphabet characters with the right check character", () => {
    expect(isUnitCode("7K3QX9M")).toBe(true)
    expect(isUnitCode("7K3QX9A")).toBe(false)
    expect(isUnitCode("7K3QX9")).toBe(false)
    expect(isUnitCode("7K3QX9O")).toBe(false)
    expect(isUnitCode("7k3qx9m")).toBe(false)
  })

  it("completes any 6 characters and catches any one changed character (seeded)", () => {
    const next = seededRandom(31)
    const pick = () => UNIT_CODE_ALPHABET.charAt(Math.floor(next() * 31))
    for (let i = 0; i < 200; i += 1) {
      const code = withCheckCharacter(Array.from({ length: 6 }, pick).join(""))
      const at = Math.floor(next() * 7)
      const shift = 1 + Math.floor(next() * 30)
      const index = (UNIT_CODE_ALPHABET.indexOf(code.charAt(at)) + shift) % 31
      const typo = `${code.slice(0, at)}${UNIT_CODE_ALPHABET.charAt(index)}${code.slice(at + 1)}`

      expect(isUnitCode(code)).toBe(true)
      expect(isUnitCode(typo)).toBe(false)
    }
    expect(() => withCheckCharacter("7K3QX")).toThrow(
      /"7K3QX" is not 6 characters/
    )
  })

  it("prefixes the QR payload so the scanner knows our labels", () => {
    expect(unitQrPayload("7K3QX9M")).toBe("SS1:7K3QX9M")
    expect(() => unitQrPayload("SS1:7K3QX9M")).toThrow(
      /"SS1:7K3QX9M" is not 7 characters/
    )
    expect(() => unitQrPayload("7K3QX9A")).toThrow(/valid check character/)
  })

  it("groups 3 + 4 for reading", () => {
    expect(groupUnitCode("7K3QX9M")).toEqual(["7K3", "QX9M"])
  })
})

describe("parseWholeNumber", () => {
  it.each([
    ["3", 3],
    [" 12 ", 12],
    ["0", 0],
    ["125", 125],
    ["126", null],
    ["-1", null],
    ["1.5", null],
    ["", null],
    ["dois", null],
  ])("reads %j as %s in 0..125", (text, expected) => {
    expect(parseWholeNumber(text, 0, 125)).toBe(expected)
  })
})

describe("layout memory", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it("starts on the default sheet and remembers the last one", () => {
    expect(rememberedLayoutId()).toBe("pimaco-a4249")

    rememberLayoutId("plain-a4-cut")

    expect(rememberedLayoutId()).toBe("plain-a4-cut")
  })

  it("ignores a saved sheet that isn't offered or doesn't exist", () => {
    localStorage.setItem("stockshift.labels.layout", "thermal-40x25")
    expect(rememberedLayoutId()).toBe("pimaco-a4249")

    localStorage.setItem("stockshift.labels.layout", "avery-l7651")
    expect(rememberedLayoutId()).toBe("pimaco-a4249")
  })

  it("survives blocked storage (Safari private browsing)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError")
    })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "QuotaExceededError")
    })

    expect(() => rememberLayoutId("pimaco-a4251")).not.toThrow()
    expect(rememberedLayoutId()).toBe("pimaco-a4249")
  })
})

describe("browserPdfDelivery", () => {
  const file = new File(["%PDF-"], "etiquetas.pdf", { type: "application/pdf" })
  afterEach(() => vi.unstubAllGlobals())

  it("can't share where the browser has no Web Share with files", () => {
    vi.stubGlobal("navigator", { canShare: undefined })

    expect(browserPdfDelivery.canShare(file)).toBe(false)
  })

  it("reports a closed share sheet as cancelled, other failures as errors", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>()
    vi.stubGlobal("navigator", { canShare: () => true, share })
    share.mockRejectedValueOnce(new DOMException("closed", "AbortError"))
    share.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"))
    share.mockResolvedValueOnce(undefined)

    expect(browserPdfDelivery.canShare(file)).toBe(true)
    expect(await browserPdfDelivery.share(file)).toBe("cancelled")
    await expect(browserPdfDelivery.share(file)).rejects.toThrow("no")
    expect(await browserPdfDelivery.share(file)).toBe("shared")
    expect(share).toHaveBeenLastCalledWith({
      files: [file],
      title: "etiquetas.pdf",
    })
  })
})

describe("jsPDF's unbundled helpers", () => {
  it("fail loudly if anything ever calls them", () => {
    expect(() => unused()).toThrow(/not bundled/)
    expect(() => Canvg.fromString()).toThrow(/not bundled/)
  })
})

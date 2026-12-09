import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  rememberedLayoutId,
  rememberLayoutId,
} from "@/components/labels/layout-memory"
import { browserPdfDelivery } from "@/components/labels/pdf-delivery"
import {
  groupUnitCode,
  isUnitCodeShape,
  unitQrPayload,
} from "@/components/labels/unit-code"
import { parseWholeNumber } from "@/components/labels/use-label-options"
import unused, { Canvg } from "@/lib/jspdf-unused-modules"

describe("unit codes", () => {
  it("accepts 7 characters of the unambiguous alphabet only", () => {
    expect(isUnitCodeShape("7K3QX9A")).toBe(true)
    expect(isUnitCodeShape("7K3QX9")).toBe(false)
    expect(isUnitCodeShape("7K3QX9O")).toBe(false)
    expect(isUnitCodeShape("7k3qx9a")).toBe(false)
    expect(isUnitCodeShape("1K3QX9A")).toBe(false)
  })

  it("prefixes the QR payload so the scanner knows our labels", () => {
    expect(unitQrPayload("7K3QX9A")).toBe("SS1:7K3QX9A")
    expect(() => unitQrPayload("SS1:7K3QX9A")).toThrow(
      /"SS1:7K3QX9A" is not 7 characters/
    )
  })

  it("groups 3 + 4 for reading", () => {
    expect(groupUnitCode("7K3QX9A")).toEqual(["7K3", "QX9A"])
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

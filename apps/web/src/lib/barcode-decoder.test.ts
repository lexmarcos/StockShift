import { describe, expect, it, vi } from "vitest"

import {
  browserDecoderSources,
  createBarcodeDecoder,
  formatsToRead,
  normalizeDetection,
  type DetectorConstructor,
  type RawDetection,
} from "./barcode-decoder"

/** A Barcode Detection API class reading `formats` and always seeing `inView`. */
function detectorReading(
  formats: readonly string[],
  inView: RawDetection[] = []
): DetectorConstructor {
  return class ScriptedDetector {
    static getSupportedFormats() {
      return Promise.resolve(formats)
    }
    detect() {
      return Promise.resolve(inView)
    }
  }
}

const ALL = ["qr_code", "ean_13", "ean_8", "upc_a"] as const
const FRAME = new Blob()

describe("normalizeDetection", () => {
  it.each([
    [
      { format: "qr_code", rawValue: " SS-7K3QX9 " },
      { format: "qr_code", value: "SS-7K3QX9" },
    ],
    [
      { format: "ean_13", rawValue: "7891234567895" },
      { format: "ean_13", value: "7891234567895" },
    ],
    [
      { format: "ean_8", rawValue: "96385074" },
      { format: "ean_8", value: "96385074" },
    ],
    [
      { format: "upc_a", rawValue: "036000291452" },
      { format: "upc_a", value: "036000291452" },
    ],
    // A UPC-A read as EAN-13 with a leading 0 is the same package.
    [
      { format: "ean_13", rawValue: "0036000291452" },
      { format: "upc_a", value: "036000291452" },
    ],
    [
      { format: "itf", rawValue: "10012345678902" },
      { format: "itf", value: "10012345678902" },
    ],
  ])("keeps %j as %j", (raw, expected) => {
    expect(normalizeDetection(raw)).toEqual(expected)
  })

  it.each([
    { format: "ean_13", rawValue: "7891234567894" }, // check digit off by one
    { format: "ean_8", rawValue: "96385075" },
    { format: "upc_a", rawValue: "036000291453" },
    { format: "itf", rawValue: "12345670" }, // valid GTIN-8 digits, but ITF only as GTIN-14
    { format: "code_128", rawValue: "ABC" }, // not a format the app reads
    { format: "qr_code", rawValue: "   " },
  ])("drops %j", (raw) => {
    expect(normalizeDetection(raw)).toBeNull()
  })
})

describe("createBarcodeDecoder", () => {
  it("uses the native decoder when it reads every format", async () => {
    const loadFallback = vi.fn()
    const decoder = await createBarcodeDecoder(ALL, {
      native: detectorReading(ALL, [{ format: "qr_code", rawValue: "A1" }]),
      loadFallback,
    })

    expect(await decoder?.detect(FRAME)).toEqual([
      { format: "qr_code", value: "A1" },
    ])
    expect(loadFallback).not.toHaveBeenCalled()
  })

  it("falls back to WebAssembly when the native one misses a format", async () => {
    const fallback = detectorReading(ALL, [
      { format: "upc_a", rawValue: "036000291452" },
    ])
    const decoder = await createBarcodeDecoder(ALL, {
      native: detectorReading(["qr_code", "ean_13"]),
      loadFallback: () => Promise.resolve(fallback),
    })

    expect(await decoder?.detect(FRAME)).toEqual([
      { format: "upc_a", value: "036000291452" },
    ])
  })

  it("drops misread barcodes from what a decoder sees", async () => {
    const decoder = await createBarcodeDecoder(ALL, {
      loadFallback: () =>
        Promise.resolve(
          detectorReading(ALL, [
            { format: "ean_13", rawValue: "7891234567894" },
            { format: "ean_13", rawValue: "7891234567895" },
          ])
        ),
    })

    expect(await decoder?.detect(FRAME)).toEqual([
      { format: "ean_13", value: "7891234567895" },
    ])
  })

  it("is null when no decoder can run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})

    const decoder = await createBarcodeDecoder(ALL, {
      loadFallback: () => Promise.reject(new Error("no WebAssembly")),
    })

    expect(decoder).toBeNull()
  })
})

describe("browserDecoderSources", () => {
  it("finds no native decoder where the browser has none (jsdom, iPhone)", () => {
    expect(browserDecoderSources().native).toBeUndefined()
  })
})

describe("formatsToRead", () => {
  it("reads UPC-A along with EAN-13 (the same package either way)", () => {
    expect(formatsToRead(["qr_code", "ean_13"])).toEqual([
      "qr_code",
      "ean_13",
      "upc_a",
    ])
    expect(formatsToRead(["qr_code"])).toEqual(["qr_code"])
  })

  it("skips a native decoder that reads EAN-13 but not UPC-A", async () => {
    const fallback = detectorReading(ALL, [
      { format: "upc_a", rawValue: "036000291452" },
    ])
    const decoder = await createBarcodeDecoder(["ean_13"], {
      native: detectorReading(["ean_13"]),
      loadFallback: () => Promise.resolve(fallback),
    })

    expect(await decoder?.detect(FRAME)).toEqual([
      { format: "upc_a", value: "036000291452" },
    ])
  })
})

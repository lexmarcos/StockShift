import { isValidGtin } from "@/utils/gtin"

// Thin project interface over barcode decoding (CLAUDE.md "Dependencies"):
// the browser's `BarcodeDetector` when it reads every format we need
// (Android Chrome), otherwise the zxing-wasm ponyfill (iPhone: no WebKit
// browser has `BarcodeDetector`), loaded only then.

/** Symbologies the app reads: platform QR labels and product barcodes. */
export type ScanFormat = "qr_code" | "ean_13" | "ean_8" | "upc_a" | "itf"

export type ScanResult = { format: ScanFormat; value: string }

/** What a decoder reads from: the live `<video>` in the app, an image file in tests. */
export type DecodeSource = HTMLVideoElement | Blob | ImageData

/** Reads every barcode visible in one frame. */
export interface BarcodeDecoder {
  detect(source: DecodeSource): Promise<ScanResult[]>
}

/** The shape of the Barcode Detection API that both decoders implement. */
export type RawDetection = { format: string; rawValue: string }
export type DetectorConstructor = {
  new (options: { formats: ScanFormat[] }): {
    detect(source: DecodeSource): Promise<RawDetection[]>
  }
  getSupportedFormats(): Promise<readonly string[]>
}

export type DecoderSources = {
  /** `globalThis.BarcodeDetector` in the app; absent on iPhone and desktop Linux. */
  native?: DetectorConstructor
  /** Loads the WebAssembly fallback; rejects when it can't run here. */
  loadFallback: () => Promise<DetectorConstructor>
}

const MANUFACTURER_FORMATS: ReadonlySet<string> = new Set([
  "ean_13",
  "ean_8",
  "upc_a",
  "itf",
])
const SCAN_FORMATS: ReadonlySet<string> = new Set([
  "qr_code",
  ...MANUFACTURER_FORMATS,
])

function isScanFormat(format: string): format is ScanFormat {
  return SCAN_FORMATS.has(format)
}

/**
 * One reading in the app's terms, or null when it can't be trusted: product
 * barcodes must carry a valid GTIN check digit (a misread bar fails it), ITF
 * only as a 14-digit GTIN carton code. A UPC-A some decoders report as an
 * EAN-13 with a leading 0 comes out as the 12-digit `upc_a` it is, so the
 * same package always gives the same value.
 *
 * @example normalizeDetection({ format: "ean_13", rawValue: "0012345678905" }) // { format: "upc_a", value: "012345678905" }
 */
export function normalizeDetection(raw: RawDetection): ScanResult | null {
  const value = raw.rawValue.trim()
  if (!isScanFormat(raw.format) || value === "") return null
  if (!MANUFACTURER_FORMATS.has(raw.format)) {
    return { format: raw.format, value }
  }
  if (!isValidGtin(value)) return null
  if (raw.format === "itf" && value.length !== 14) return null
  if (raw.format === "ean_13" && value.startsWith("0")) {
    return { format: "upc_a", value: value.slice(1) }
  }
  return { format: raw.format, value }
}

/**
 * The formats actually read for `formats`: asking for EAN-13 includes UPC-A,
 * because a UPC-A is an EAN-13 with a leading 0 and comes out as `upc_a`
 * (see `normalizeDetection`), whichever decoder read it.
 *
 * @example formatsToRead(["ean_13"]) // ["ean_13", "upc_a"]
 */
export function formatsToRead(formats: readonly ScanFormat[]): ScanFormat[] {
  const read = [...formats]
  if (read.includes("ean_13") && !read.includes("upc_a")) read.push("upc_a")
  return read
}

async function nativeReadsAll(
  native: DetectorConstructor | undefined,
  formats: readonly ScanFormat[]
): Promise<boolean> {
  if (!native) return false
  try {
    const supported = new Set(await native.getSupportedFormats())
    return formats.every((format) => supported.has(format))
  } catch {
    return false
  }
}

/**
 * A decoder for `formats`: native when it reads all of them, else the
 * WebAssembly fallback. Null when neither can run (no WebAssembly, the
 * decoder file didn't load): the scanner then offers manual entry only.
 *
 * @example const decoder = await createBarcodeDecoder(["qr_code", "ean_13"], browserDecoderSources())
 */
export async function createBarcodeDecoder(
  formats: readonly ScanFormat[],
  sources: DecoderSources
): Promise<BarcodeDecoder | null> {
  const read = formatsToRead(formats)
  let Detector: DetectorConstructor
  if (sources.native && (await nativeReadsAll(sources.native, read))) {
    Detector = sources.native
  } else {
    try {
      Detector = await sources.loadFallback()
    } catch (error) {
      console.warn("barcode decoder unavailable", error)
      return null
    }
  }
  const detector = new Detector({ formats: read })
  return {
    async detect(source) {
      const found = await detector.detect(source)
      return found.flatMap((raw) => normalizeDetection(raw) ?? [])
    },
  }
}

function isDetectorConstructor(value: unknown): value is DetectorConstructor {
  return (
    typeof value === "function" &&
    "getSupportedFormats" in value &&
    typeof value.getSupportedFormats === "function"
  )
}

/**
 * The browser's decoders: native `BarcodeDetector` if present, zxing-wasm
 * (own chunk + self-hosted `.wasm`) otherwise.
 *
 * @example await createBarcodeDecoder(formats, browserDecoderSources())
 */
export function browserDecoderSources(): DecoderSources {
  // Not in TypeScript's DOM types; missing on iPhone and desktop Linux.
  const native: unknown = Reflect.get(globalThis, "BarcodeDetector")
  return {
    native: isDetectorConstructor(native) ? native : undefined,
    loadFallback: async () => {
      const { loadZxingDetector } = await import("./zxing-detector")
      return loadZxingDetector()
    },
  }
}

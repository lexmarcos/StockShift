// @vitest-environment node
// The real WebAssembly decoder against image files: what an iPhone runs.
// Node environment: the ponyfill decodes a Blob inside the wasm when there's
// no `Image`/`createImageBitmap` (jsdom has an `Image` that can't decode).
import { readFileSync } from "node:fs"
import path from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import {
  createBarcodeDecoder,
  type BarcodeDecoder,
  type ScanFormat,
} from "@/lib/barcode-decoder"
import { loadZxingDetector } from "@/lib/zxing-detector"

const FIXTURES = path.join(
  import.meta.dirname,
  "../components/scanner/fixtures"
)
const FORMATS: ScanFormat[] = ["qr_code", "ean_13", "ean_8", "upc_a"]

function fixture(name: string): Blob {
  return new Blob([readFileSync(path.join(FIXTURES, name))], {
    type: "image/png",
  })
}

// Node lacks the DOMRectReadOnly the ponyfill builds bounding boxes with.
class TestRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x
    this.y = y
    this.width = width
    this.height = height
  }
}

describe("zxing fallback decoder", () => {
  let decoder: BarcodeDecoder

  beforeAll(async () => {
    if (!("DOMRectReadOnly" in globalThis)) {
      Object.assign(globalThis, { DOMRectReadOnly: TestRect })
    }
    const wasm = readFileSync(
      path.join(
        import.meta.dirname,
        "../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"
      )
    )
    const wasmBinary = wasm.buffer.slice(
      wasm.byteOffset,
      wasm.byteOffset + wasm.byteLength
    )
    const found = await createBarcodeDecoder(FORMATS, {
      loadFallback: () => loadZxingDetector({ wasmBinary }),
    })
    if (!found) throw new Error("zxing decoder failed to load")
    decoder = found
  })

  it("reads a platform QR label", async () => {
    expect(await decoder.detect(fixture("qr-label.png"))).toEqual([
      { format: "qr_code", value: "SS-7K3QX9" },
    ])
  })

  it("reads an EAN-13 with a valid check digit", async () => {
    expect(await decoder.detect(fixture("ean-13.png"))).toEqual([
      { format: "ean_13", value: "7891234567895" },
    ])
  })

  it("reads a UPC-A as its 12 digits", async () => {
    expect(await decoder.detect(fixture("upc-a.png"))).toEqual([
      { format: "upc_a", value: "012345678905" },
    ])
  })

  it("finds nothing in an image without a barcode", async () => {
    expect(await decoder.detect(fixture("no-barcode.png"))).toEqual([])
  })
})

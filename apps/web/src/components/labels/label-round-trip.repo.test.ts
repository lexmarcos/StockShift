// @vitest-environment node
// Round trip: labels as the generator draws them, rasterized like a camera
// frame and read by the app's own zxing decoder (what iPhones run), back to
// "SS1:<code>". Node environment and the "wasm" test project, like
// lib/zxing-detector.repo.test.ts.
import { readFileSync } from "node:fs"
import path from "node:path"
import { deflateSync } from "node:zlib"

import { beforeAll, describe, expect, it } from "vitest"

import { bitmapPng } from "@/components/labels/bitmap-png"
import {
  qrPlacement,
  type PrintableLabel,
} from "@/components/labels/label-design"
import { hasHalves } from "@/components/labels/label-halves"
import {
  LABEL_LAYOUTS,
  type LabelLayout,
} from "@/components/labels/label-layouts"
import {
  rollLabelRenderer,
  rollPairRenderer,
} from "@/components/labels/roll-labels"
import type { LabelBitmap } from "@/components/labels/roll-raster"
import { planSheets } from "@/components/labels/sheet-plan"
import { withCheckCharacter } from "@/components/labels/unit-code"
import {
  createBarcodeDecoder,
  type BarcodeDecoder,
} from "@/lib/barcode-decoder"
import { encodeQr } from "@/lib/qr-code"
import { loadZxingDetector } from "@/lib/zxing-detector"
import { BoxTextInk } from "@/testing/box-text-ink"
import { rasterizePage, type GreyImage } from "@/testing/rasterize-page"

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, "latin1")
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

function png(image: GreyImage): Blob {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(image.width, 0)
  header.writeUInt32BE(image.height, 4)
  header.set([8, 0, 0, 0, 0], 8)
  const rows = Buffer.alloc((image.width + 1) * image.height)
  for (let y = 0; y < image.height; y += 1) {
    rows.set(
      image.pixels.subarray(y * image.width, (y + 1) * image.width),
      y * (image.width + 1) + 1
    )
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const file = Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ])
  return new Blob([file], { type: "image/png" })
}

let decoder: BarcodeDecoder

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

beforeAll(async () => {
  if (!("DOMRectReadOnly" in globalThis))
    Object.assign(globalThis, { DOMRectReadOnly: TestRect })
  const wasm = readFileSync(
    path.join(
      import.meta.dirname,
      "../../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"
    )
  )
  const wasmBinary = wasm.buffer.slice(
    wasm.byteOffset,
    wasm.byteOffset + wasm.byteLength
  )
  const found = await createBarcodeDecoder(["qr_code"], {
    loadFallback: () => loadZxingDetector({ wasmBinary }),
  })
  if (!found) throw new Error("zxing decoder failed to load")
  decoder = found
})

const ALPHABET = "23456789ABCDEFXHJKMNP9RSTUVWKYZ"

function labels(count: number): PrintableLabel[] {
  return Array.from({ length: count }, (_, i) => ({
    code: withCheckCharacter(
      `7K${ALPHABET[Math.floor(i / 31) % 31]}${ALPHABET[i % 31]}QX`
    ),
    productName: "Desodorante Colônia Kaiak Aventura",
    variantLabel: "100 ml",
    lotCode: "L2201A",
    expiresOn: "2027-03-31",
  }))
}

async function readPayloads(image: GreyImage): Promise<string[]> {
  const found = await decoder.detect(png(image))
  return found.map((result) => result.value).toSorted()
}

/** The first `rows` rows of a full first sheet: neighbours, text and all. */
function firstRows(layout: LabelLayout, rows: number) {
  const count = layout.grid.columns * layout.grid.rows
  const all = labels(count)
  const [page] = planSheets(
    { labels: all, layout, skip: 0, copies: 1 },
    encodeQr
  )
  if (!page) throw new Error(`no page planned for ${layout.id}`)
  const shown = all.slice(0, layout.grid.columns * rows)
  const region = {
    x: 0,
    y: 0,
    width: layout.page.widthMm,
    height: Math.min(
      layout.page.heightMm,
      layout.grid.topMm + rows * layout.grid.pitchYMm
    ),
  }
  return {
    page,
    region,
    expected: shown.map((label) => `SS1:${label.code}`).toSorted(),
  }
}

describe.each(Object.values(LABEL_LAYOUTS))(
  "$id printed and read back",
  (layout) => {
    it("reads every label of the first rows, as a phone ~15 cm away sees them", async () => {
      // 720p across ~15 cm of paper ≈ 8 px/mm, slightly out of focus.
      const { page, region, expected } = firstRows(layout, 2)

      expect(
        await readPayloads(rasterizePage(page, region, 8, { blur: true }))
      ).toEqual(expected)
    })

    it("reads at 2.5 pixels per module (far away or a weak camera)", async () => {
      const { page, region, expected } = firstRows(layout, 1)
      const pxPerMm = 2.5 / layout.design.moduleMm

      expect(
        await readPayloads(rasterizePage(page, region, pxPerMm, { blur: true }))
      ).toEqual(expected)
    })
  }
)

describe("error correction Q on a tiny label", () => {
  const layout = LABEL_LAYOUTS["pimaco-a4249"]
  const label: PrintableLabel = {
    code: "7K3QX9M",
    productName: "Kaiak",
    expiresOn: "2027-03-31",
  }
  const placement = qrPlacement(layout.design, layout.label)
  const module = layout.design.moduleMm
  const region = {
    x: layout.grid.leftMm,
    y: layout.grid.topMm,
    width: layout.label.widthMm,
    height: layout.label.heightMm,
  }

  // A 3 × 3 mm blot (6 × 6 modules, a twelfth of the symbol) over its data:
  // Q (25% recovery) reads through it; M (15%) didn't at these spots.
  it.each([
    [13, 13],
    [9, 13],
    [13, 9],
    [15, 15],
  ])(
    "reads SS1:7K3QX9M through an ink blot at module %i,%i",
    async (column, row) => {
      const [page] = planSheets(
        { labels: [label], layout, skip: 0, copies: 1 },
        encodeQr
      )
      const blot = {
        x: region.x + placement.symbol.x + column * module,
        y: region.y + placement.symbol.y + row * module,
        width: 6 * module,
        height: 6 * module,
      }

      expect(
        await readPayloads(rasterizePage(page, region, 12, { blots: [blot] }))
      ).toEqual(["SS1:7K3QX9M"])
    }
  )
})

// What the thermal printer gets (and the Niimbot app's image): the 1-bit
// bitmap at 3 dots per module, read from its PNG exactly as encoded.
describe("Niimbot 12 × 40 mm roll bitmap read back", () => {
  const layout = LABEL_LAYOUTS["niimbot-d110-12x40"]

  it.each(labels(6).map((label) => [label.code, label]))(
    "reads SS1:%s from the thresholded bitmap",
    async (code, label) => {
      const render = rollLabelRenderer(
        layout,
        203,
        encodeQr,
        new BoxTextInk().paint
      )
      const image = await bitmapPng(render(label), 203)
      const found = await decoder.detect(
        new Blob([image], { type: "image/png" })
      )

      expect(found.map((result) => result.value)).toEqual([`SS1:${code}`])
    }
  )
})

/** The codes zxing reads in a roll bitmap, sorted. */
async function readBitmap(bitmap: LabelBitmap): Promise<string[]> {
  const image = await bitmapPng(bitmap, 203)
  const found = await decoder.detect(new Blob([image], { type: "image/png" }))
  return found.map((result) => result.value).toSorted()
}

// "2 por etiqueta": she cuts each label in half with scissors, maybe 1 mm
// off the guide, and sticks each half on a bottle that may be dark. Each
// half must read its own code and nothing else; an uncut label reads both
// (which is why the overlay says to cut first).
describe("Niimbot 2 per label: each half read back after the cut", () => {
  const layout = LABEL_LAYOUTS["niimbot-d110-12x40"]
  if (!hasHalves(layout)) throw new Error("the Niimbot roll lost its halves")
  const [left, right] = labels(2)
  if (!left || !right) throw new Error("labels(2) is short")
  const bitmap = rollPairRenderer(
    layout,
    203,
    encodeQr,
    new BoxTextInk().paint
  )({ left, right })
  /** Black around the piece: a dark bottle behind a half label. */
  const PAD = 24

  /** Columns `from`..`to` of the label on a black field. */
  function piece(from: number, to: number): LabelBitmap {
    const width = to - from + 2 * PAD
    const height = bitmap.height + 2 * PAD
    const bits = new Uint8Array(width * height).fill(1)
    for (let y = 0; y < bitmap.height; y += 1) {
      bits.set(
        bitmap.bits.subarray(y * bitmap.width + from, y * bitmap.width + to),
        (y + PAD) * width + PAD
      )
    }
    return { width, height, bits }
  }

  // 8 dots per mm: the guide is at 160 (20 mm).
  it.each([19, 20, 21])(
    "cut at %i mm, each half reads only its own code",
    async (mm) => {
      const cut = mm * 8

      expect(await readBitmap(piece(0, cut))).toEqual([`SS1:${left.code}`])
      expect(await readBitmap(piece(cut, bitmap.width))).toEqual([
        `SS1:${right.code}`,
      ])
    }
  )

  it("an uncut label reads both codes", async () => {
    expect(await readBitmap(piece(0, bitmap.width))).toEqual(
      [`SS1:${left.code}`, `SS1:${right.code}`].toSorted()
    )
  })
})

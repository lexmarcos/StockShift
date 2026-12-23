import { describe, expect, it } from "vitest"

import { bitmapPng } from "@/components/labels/bitmap-png"
import { blankBitmap, inkRect } from "@/components/labels/roll-raster"

type Chunk = { type: string; data: Uint8Array }

function chunks(png: Uint8Array): Chunk[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const found: Chunk[] = []
  for (let offset = 8; offset < png.length;) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...png.slice(offset + 4, offset + 8))
    found.push({ type, data: png.slice(offset + 8, offset + 8 + length) })
    offset += 12 + length
  }
  return found
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  }).pipeThrough(new DecompressionStream("deflate"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

describe("bitmapPng", () => {
  it("writes 8-bit grey at the bitmap's size, ink black and paper white", async () => {
    const bitmap = blankBitmap(320, 96)
    inkRect(bitmap, { x: 5, y: 2, width: 3, height: 1 })

    const png = await bitmapPng(bitmap, 203)
    const [header, density, data] = chunks(png)
    const head = new DataView(header?.data.buffer ?? new ArrayBuffer(13))

    expect(Array.from(png.slice(0, 8))).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ])
    expect(header?.type).toBe("IHDR")
    expect([head.getUint32(0), head.getUint32(4)]).toEqual([320, 96])
    expect(Array.from(header?.data.slice(8, 10) ?? [])).toEqual([8, 0])
    // 203 dpi = 7992 dots per metre, unit metre.
    expect(density?.type).toBe("pHYs")
    expect(
      new DataView(density?.data.buffer ?? new ArrayBuffer(9)).getUint32(0)
    ).toBe(7992)
    const rows = await inflate(new Uint8Array(data?.data ?? []))
    const pixel = (x: number, y: number) => rows[y * 321 + 1 + x]

    expect(rows.length).toBe(321 * 96)
    expect([pixel(4, 2), pixel(5, 2), pixel(7, 2), pixel(8, 2)]).toEqual([
      255, 0, 0, 255,
    ])
    expect(pixel(5, 1)).toBe(255)
    expect(chunks(png).map((chunk) => chunk.type)).toEqual([
      "IHDR",
      "pHYs",
      "IDAT",
      "IEND",
    ])
  })
})

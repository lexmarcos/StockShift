import type { LabelBitmap } from "./roll-raster"

// A label bitmap as a PNG for the Niimbot app (iPhone: no Web Bluetooth).
// 8-bit grey, every pixel 0 or 255, at the printer's own dot count, with its
// density in pHYs so an app that reads it sizes the image to the label. Zlib
// through the browser's CompressionStream: no PNG library in the bundle.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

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

function u32(value: number): number[] {
  return [
    value >>> 24,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = Uint8Array.from({ length: type.length }, (_, index) =>
    type.charCodeAt(index)
  )
  const body = new Uint8Array(typed.length + data.length)
  body.set(typed)
  body.set(data, typed.length)
  return Uint8Array.from([...u32(data.length), ...body, ...u32(crc32(body))])
}

/** Scanlines with filter byte 0: ink is 0 (black), paper 255. */
function scanlines(bitmap: LabelBitmap): Uint8Array<ArrayBuffer> {
  const rows = new Uint8Array((bitmap.width + 1) * bitmap.height)
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let x = 0; x < bitmap.width; x += 1) {
      const ink = bitmap.bits[y * bitmap.width + x] === 1
      rows[y * (bitmap.width + 1) + 1 + x] = ink ? 0 : 255
    }
  }
  return rows
}

async function zlib(
  bytes: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  }).pipeThrough(new CompressionStream("deflate"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * The bitmap as PNG bytes, `dpi` recorded as pixels per metre.
 *
 * @example const png = await bitmapPng(render(label), 203)
 */
export async function bitmapPng(
  bitmap: LabelBitmap,
  dpi: number
): Promise<Uint8Array<ArrayBuffer>> {
  const header = Uint8Array.from([
    ...u32(bitmap.width),
    ...u32(bitmap.height),
    8, // bit depth
    0, // greyscale
    0,
    0,
    0,
  ])
  const perMetre = Math.round(dpi / 0.0254)
  const density = Uint8Array.from([...u32(perMetre), ...u32(perMetre), 1])
  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk("IHDR", header),
    chunk("pHYs", density),
    chunk("IDAT", await zlib(scanlines(bitmap))),
    chunk("IEND", new Uint8Array()),
  ]
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    file.set(part, offset)
    offset += part.length
  }
  return file
}

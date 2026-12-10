import { describe, expect, it } from "vitest"

import {
  compress,
  fitWithin,
  MAX_PHOTO_BYTES,
  preparePhoto,
  TARGET_PHOTO_BYTES,
  type DecodedPhoto,
  type PhotoDecoder,
} from "./prepare-photo"

function photo(size: number, type = "image/jpeg", name = "foto.jpg"): File {
  return new File([new Uint8Array(size)], name, { type })
}

/** JPEG size the fake "encodes" for an edge and a quality. */
type SizeOf = (edge: number, quality: number) => number

/**
 * A decoder that "decodes" to fixed dimensions and "encodes" blobs of a
 * chosen size, recording every encode as [edge, quality].
 */
class FakeDecoder {
  readonly encodes: Array<[number, number]> = []
  closed = 0
  private readonly width: number
  private readonly height: number
  private readonly sizeOf: SizeOf | "fail"

  constructor(width: number, height: number, sizeOf: SizeOf | "fail") {
    this.width = width
    this.height = height
    this.sizeOf = sizeOf
  }

  readonly decode: PhotoDecoder = () => {
    const sizeOf = this.sizeOf
    if (sizeOf === "fail") return Promise.reject(new Error("can't decode"))
    const decoded: DecodedPhoto = {
      width: this.width,
      height: this.height,
      encode: (edge, quality) => {
        this.encodes.push([edge, quality])
        const bytes = new Uint8Array(sizeOf(edge, quality))
        return Promise.resolve(new Blob([bytes], { type: "image/jpeg" }))
      },
      close: () => {
        this.closed += 1
      },
    }
    return Promise.resolve(decoded)
  }
}

const KB = 1024

describe("fitWithin", () => {
  it.each([
    [4000, 3000, 2048, { width: 2048, height: 1536 }],
    [3000, 4000, 2048, { width: 1536, height: 2048 }],
    [800, 600, 2048, { width: 800, height: 600 }],
    [5000, 1, 2048, { width: 2048, height: 1 }],
  ])("%i×%i in %i → %o", (w, h, max, size) => {
    expect(fitWithin(w, h, max)).toEqual(size)
  })
})

describe("compress", () => {
  it("stops at the first quality that fits 900 KB", async () => {
    const decoder = new FakeDecoder(4000, 3000, (_, q) =>
      q > 0.75 ? 1200 * KB : 800 * KB
    )
    const blob = await compress(await decoder.decode(new Blob()))
    expect(blob.size).toBe(800 * KB)
    expect(decoder.encodes).toEqual([
      [2048, 0.85],
      [2048, 0.77],
      [2048, 0.69],
    ])
  })

  it("scales down at the floor quality when no quality fits", async () => {
    const decoder = new FakeDecoder(4000, 3000, (edge) =>
      edge > 1400 ? 2000 * KB : 700 * KB
    )
    const blob = await compress(await decoder.decode(new Blob()))
    expect(blob.size).toBe(700 * KB)
    expect(decoder.encodes.slice(4)).toEqual([
      [1638, 0.6],
      [1310, 0.6],
    ])
  })

  it("never scales a small photo up", async () => {
    const decoder = new FakeDecoder(1200, 900, () => 300 * KB)
    await compress(await decoder.decode(new Blob()))
    expect(decoder.encodes).toEqual([[1200, 0.85]])
  })

  it("gives up shrinking at 640 px and returns the last try", async () => {
    const decoder = new FakeDecoder(4000, 3000, () => 1000 * KB)
    const blob = await compress(await decoder.decode(new Blob()))
    expect(blob.size).toBe(1000 * KB)
    const edges = decoder.encodes.map(([edge]) => edge)
    expect(Math.min(...edges)).toBeGreaterThanOrEqual(640)
    expect(edges.at(-1)).toBe(670)
  })
})

describe("preparePhoto", () => {
  it("refuses a type the API won't take, naming the file", async () => {
    const decoder = new FakeDecoder(10, 10, () => 10)
    expect(
      await preparePhoto(photo(10, "image/heic", "IMG_1.heic"), decoder.decode)
    ).toEqual({
      ok: false,
      message:
        "A foto IMG_1.heic não está em um formato aceito. Use JPEG, PNG ou WebP.",
    })
  })

  it("sends a JPEG already within 900 KB and 2048 px as it is", async () => {
    const decoder = new FakeDecoder(2048, 1536, () => 10)
    const file = photo(TARGET_PHOTO_BYTES)
    expect(await preparePhoto(file, decoder.decode)).toEqual({
      ok: true,
      blob: file,
    })
    expect(decoder.encodes).toEqual([])
    expect(decoder.closed).toBe(1)
  })

  it.each([
    ["a small PNG", photo(50 * KB, "image/png", "a.png"), 800, 600],
    ["a JPEG over 900 KB", photo(TARGET_PHOTO_BYTES + 1), 800, 600],
    ["a light JPEG over 2048 px", photo(500 * KB), 3000, 2000],
  ])("re-encodes %s", async (_, file, width, height) => {
    const decoder = new FakeDecoder(width, height, () => 400 * KB)
    const prepared = await preparePhoto(file, decoder.decode)
    expect(prepared.ok && prepared.blob.size).toBe(400 * KB)
    expect(prepared.ok && prepared.blob.type).toBe("image/jpeg")
    expect(decoder.encodes[0]).toEqual([Math.min(2048, width), 0.85])
  })

  it("sends the original when it can't decode but it fits", async () => {
    const file = photo(MAX_PHOTO_BYTES)
    const decoder = new FakeDecoder(0, 0, "fail")
    expect(await preparePhoto(file, decoder.decode)).toEqual({
      ok: true,
      blob: file,
    })
  })

  it("explains the 5 MB limit when nothing makes it fit", async () => {
    const big = photo(MAX_PHOTO_BYTES + 1, "image/png", "grande.png")
    for (const decoder of [
      new FakeDecoder(0, 0, "fail"),
      new FakeDecoder(8000, 6000, () => MAX_PHOTO_BYTES + 1),
    ])
      expect(await preparePhoto(big, decoder.decode)).toEqual({
        ok: false,
        message: "A foto grande.png passa de 5 MB. Escolha uma foto menor.",
      })
  })
})

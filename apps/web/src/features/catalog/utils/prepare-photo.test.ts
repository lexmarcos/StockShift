import { describe, expect, it } from "vitest"

import {
  fitWithin,
  MAX_PHOTO_BYTES,
  preparePhoto,
  RESIZE_ABOVE_BYTES,
  type PhotoResizer,
} from "./prepare-photo"

function photo(size: number, type = "image/jpeg", name = "foto.jpg"): File {
  return new File([new Uint8Array(size)], name, { type })
}

/** A resizer that "encodes" to a blob of a chosen size and records calls. */
class FakeResizer {
  readonly calls: number[] = []
  private readonly outputSize: number | "fail"

  constructor(outputSize: number | "fail") {
    this.outputSize = outputSize
  }

  readonly resize: PhotoResizer = (_, maxEdge) => {
    this.calls.push(maxEdge)
    if (this.outputSize === "fail")
      return Promise.reject(new Error("can't decode"))
    return Promise.resolve(
      new Blob([new Uint8Array(this.outputSize)], { type: "image/jpeg" })
    )
  }
}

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

describe("preparePhoto", () => {
  it("refuses a type the API won't take, naming the file", async () => {
    const resizer = new FakeResizer(10)
    expect(
      await preparePhoto(photo(10, "image/heic", "IMG_1.heic"), resizer.resize)
    ).toEqual({
      ok: false,
      message:
        "A foto IMG_1.heic não está em um formato aceito. Use JPEG, PNG ou WebP.",
    })
  })

  it("sends small photos as they are", async () => {
    const resizer = new FakeResizer(10)
    const file = photo(RESIZE_ABOVE_BYTES)
    expect(await preparePhoto(file, resizer.resize)).toEqual({
      ok: true,
      blob: file,
    })
    expect(resizer.calls).toEqual([])
  })

  it("scales big photos down to 2048 px", async () => {
    const resizer = new FakeResizer(400_000)
    const prepared = await preparePhoto(photo(8_000_000), resizer.resize)
    expect(prepared.ok && prepared.blob.size).toBe(400_000)
    expect(resizer.calls).toEqual([2048])
  })

  it("sends the original when it can't resize but it fits", async () => {
    const file = photo(MAX_PHOTO_BYTES)
    expect(await preparePhoto(file, new FakeResizer("fail").resize)).toEqual({
      ok: true,
      blob: file,
    })
  })

  it("explains the 5 MB limit when nothing makes it fit", async () => {
    const big = photo(MAX_PHOTO_BYTES + 1, "image/png", "grande.png")
    for (const resizer of [
      new FakeResizer("fail"),
      new FakeResizer(MAX_PHOTO_BYTES + 1),
    ])
      expect(await preparePhoto(big, resizer.resize)).toEqual({
        ok: false,
        message: "A foto grande.png passa de 5 MB. Escolha uma foto menor.",
      })
  })
})

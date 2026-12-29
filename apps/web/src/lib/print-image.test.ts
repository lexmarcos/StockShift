import { afterEach, describe, expect, it, vi } from "vitest"

import { fitInside, printImageOnCanvas } from "./print-image"

describe("fitInside", () => {
  it("shrinks to the side that doesn't fit, proportions kept", () => {
    const max = { width: 600, height: 300 }

    expect(fitInside({ width: 1200, height: 400 }, max)).toEqual({
      width: 600,
      height: 200,
    })
    expect(fitInside({ width: 1000, height: 1000 }, max)).toEqual({
      width: 300,
      height: 300,
    })
  })

  it("never enlarges, and never reaches zero", () => {
    const max = { width: 600, height: 300 }

    expect(fitInside({ width: 50, height: 20 }, max)).toEqual({
      width: 50,
      height: 20,
    })
    expect(fitInside({ width: 8000, height: 1 }, max).height).toBe(1)
  })
})

/** What `printImageOnCanvas` does to a canvas, in order (jsdom has none). */
class RecordingContext {
  readonly steps: string[] = []
  fillStyle = ""
  imageSmoothingQuality = "low"

  fillRect(...rect: number[]): void {
    this.steps.push(`fill ${this.fillStyle} ${rect.join(" ")}`)
  }

  drawImage(_image: unknown, ...rect: number[]): void {
    this.steps.push(`draw ${rect.join(" ")}`)
  }
}

function installCanvas(decode: () => Promise<void>): RecordingContext {
  const context = new RecordingContext()
  Object.defineProperties(HTMLImageElement.prototype, {
    decode: { value: decode, configurable: true },
  })
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
    1200
  )
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(
    400
  )
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    value: () => context,
    configurable: true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
    (type) => `data:${type},x`
  )
  return context
}

describe("printImageOnCanvas", () => {
  const jsdomGetContext = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    "getContext"
  )

  afterEach(() => {
    vi.restoreAllMocks()
    if (jsdomGetContext)
      Object.defineProperty(
        HTMLCanvasElement.prototype,
        "getContext",
        jsdomGetContext
      )
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode")
  })

  it("paints white, then the image at print size, as a JPEG", async () => {
    const context = installCanvas(() => Promise.resolve())

    const printed = await printImageOnCanvas("/api/company/logo/a", {
      width: 600,
      height: 300,
    })

    expect(printed).toEqual({
      width: 600,
      height: 200,
      jpeg: "data:image/jpeg,x",
    })
    expect(context.steps).toEqual(["fill #fff 0 0 600 200", "draw 0 0 600 200"])
  })

  it("rejects an image that can't be opened", async () => {
    installCanvas(() => Promise.reject(new Error("can't decode")))

    await expect(
      printImageOnCanvas("/api/company/logo/a", { width: 10, height: 10 })
    ).rejects.toThrow("can't decode")
  })
})

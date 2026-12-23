import { afterEach, describe, expect, it, vi } from "vitest"

import { canvasTextInk } from "@/components/labels/canvas-text-ink"

type Drawn = {
  font: string
  text: string
  x: number
  y: number
  maxWidth?: number
}

/** jsdom has no 2D canvas: a context that records text and returns chosen pixels. */
function stubCanvas(pixels: number[][]) {
  const drawn: Drawn[] = []
  const context = {
    font: "",
    fillStyle: "",
    textBaseline: "",
    fillRect: () => {},
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      drawn.push({ font: this.font, text, x, y, maxWidth })
    },
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: Uint8ClampedArray.from(
        pixels.flatMap(([grey = 255]) => [grey, grey, grey, 255])
      ),
    }),
  }
  if (!drawsLikeContext(context)) throw new Error("fake context lost fillText")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context)
  return drawn
}

/** canvasTextInk only sets font and styles, fills, writes text and reads pixels. */
function drawsLikeContext(value: object): value is CanvasRenderingContext2D {
  return "fillText" in value && "getImageData" in value
}

afterEach(() => vi.restoreAllMocks())

describe("canvasTextInk", () => {
  it("draws each line in the PDF font's family, squeezed to its measured width", () => {
    const drawn = stubCanvas([[255], [255]])

    canvasTextInk(
      [
        {
          text: "7K3 QX9M",
          x: 91,
          y: 30,
          font: "code",
          sizePx: 31,
          maxWidth: 148.6,
        },
        {
          text: "Val. 03/27",
          x: 91,
          y: 80,
          font: "text-bold",
          sizePx: 19.7,
          maxWidth: 70,
        },
      ],
      { width: 2, height: 1 }
    )

    expect(drawn).toEqual([
      {
        font: "700 31px 'Courier New', Courier, monospace",
        text: "7K3 QX9M",
        x: 91,
        y: 30,
        maxWidth: 148.6,
      },
      {
        font: "700 19.7px Helvetica, Arial, sans-serif",
        text: "Val. 03/27",
        x: 91,
        y: 80,
        maxWidth: 70,
      },
    ])
  })

  it("inks pixels darker than mid-grey and nothing lighter", () => {
    stubCanvas([[0], [127], [129], [255]])

    const mask = canvasTextInk([], { width: 4, height: 1 })

    expect(Array.from(mask)).toEqual([1, 1, 0, 0])
  })
})

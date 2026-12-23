import { PRINT_FONTS } from "./print-fonts"
import type { TextInk } from "./roll-raster"

// Text for roll labels, painted by the browser: the only part of a thermal
// label that needs a canvas (jsdom and Node have none, so tests use
// `BoxTextInk`). Black on white, then every pixel darker than mid-grey
// becomes a dot: antialiased edges must not reach the printer as grey,
// which it would ink as solid black.

const INK_BELOW_LUMINANCE = 128

/**
 * @example rollLabelRenderer(layout, 203, encodeQr, canvasTextInk)
 */
export const canvasTextInk: TextInk = (texts, size) => {
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) {
    throw new Error(
      `no 2D canvas for a ${size.width} × ${size.height} label: expected a browser with canvas`
    )
  }
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, size.width, size.height)
  context.fillStyle = "#000000"
  context.textBaseline = "alphabetic"
  for (const text of texts) {
    const font = PRINT_FONTS[text.font]
    context.font = `${font.weight} ${text.sizePx}px ${font.family}`
    // maxWidth squeezes a wider fallback font into the measured width.
    context.fillText(text.text, text.x, text.y, text.maxWidth)
  }
  return thresholded(context.getImageData(0, 0, size.width, size.height))
}

function thresholded(image: ImageData): Uint8Array {
  const mask = new Uint8Array(image.width * image.height)
  for (let index = 0; index < mask.length; index += 1) {
    const red = image.data[index * 4] ?? 255
    const green = image.data[index * 4 + 1] ?? 255
    const blue = image.data[index * 4 + 2] ?? 255
    const luminance = 0.299 * red + 0.587 * green + 0.114 * blue
    mask[index] = luminance < INK_BELOW_LUMINANCE ? 1 : 0
  }
  return mask
}

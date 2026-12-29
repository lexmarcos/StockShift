// An image as the PDF writer takes it: upright (a phone photo's EXIF turn
// applied), over white like the paper, no bigger than the print needs.
// Re-encoding also makes any JPEG or PNG one jsPDF can embed as it is.

export type PixelSize = { width: number; height: number }

/** A JPEG as a `data:` URL, with its size in pixels. */
export type PrintableImage = PixelSize & { jpeg: string }

/** Loads the image at `src`, at most `max` pixels; the browser's is `printImageOnCanvas`. */
export type ImagePrinter = (
  src: string,
  max: PixelSize
) => Promise<PrintableImage>

/** Flat colours and letters keep clean edges at this quality. */
const JPEG_QUALITY = 0.92

/**
 * The largest size with the image's proportions inside `max`; never larger
 * than the image itself.
 *
 * @example fitInside({ width: 1200, height: 400 }, { width: 600, height: 300 }) // { width: 600, height: 200 }
 */
export function fitInside(size: PixelSize, max: PixelSize): PixelSize {
  const scale = Math.min(1, max.width / size.width, max.height / size.height)
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  }
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

/**
 * The browser's `ImagePrinter`. Rejects when the image can't be fetched or
 * decoded.
 *
 * @example const logo = await printImageOnCanvas(companyLogoSrc(settings.logo), RECEIPT_LOGO_PX)
 */
export async function printImageOnCanvas(
  src: string,
  max: PixelSize
): Promise<PrintableImage> {
  const image = await loadImage(src)
  const size = fitInside(
    { width: image.naturalWidth, height: image.naturalHeight },
    max
  )
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext("2d")
  if (!context) throw new Error(`no 2d canvas context to print ${src}`)
  // JPEG has no transparency: a PNG's clear pixels would turn black.
  context.fillStyle = "#fff"
  context.fillRect(0, 0, size.width, size.height)
  context.imageSmoothingQuality = "high"
  context.drawImage(image, 0, 0, size.width, size.height)
  return { ...size, jpeg: canvas.toDataURL("image/jpeg", JPEG_QUALITY) }
}

import {
  fitInside,
  type ImagePrinter,
  type PixelSize,
  type PrintableImage,
} from "@/lib/print-image"

// Start of image, the JFIF segment every canvas writes (jsPDF skips the first
// segment unread), then the frame header up to the sides.
const JFIF = [
  0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1,
  0, 0,
]
const START_OF_FRAME = [0xff, 0xc0, 0, 11, 8]
const ONE_COMPONENT = [1, 1, 0x11, 0]

/**
 * A `data:` JPEG that is only a header: jsPDF embeds it unread, taking its
 * sides from here.
 *
 * @example headerJpeg({ width: 600, height: 200 })
 */
export function headerJpeg({ width, height }: PixelSize): PrintableImage {
  const bytes = [
    ...JFIF,
    ...START_OF_FRAME,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    ...ONE_COMPONENT,
  ]
  const jpeg = `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`
  return { width, height, jpeg }
}

/**
 * The canvas for tests (jsdom has none): every image is `size` pixels;
 * `printed` keeps the addresses asked for, `fails` scripts one that can't
 * be fetched or decoded.
 *
 * @example const images = new FakeImagePrinter(); renderApp(url, { delivery: { pdf, opener, printImage: images.print } })
 */
export class FakeImagePrinter {
  readonly printed: string[] = []
  fails = false
  private readonly size: PixelSize

  constructor(size: PixelSize = { width: 600, height: 200 }) {
    this.size = size
  }

  readonly print: ImagePrinter = (src, max) => {
    if (this.fails) return Promise.reject(new Error(`can't decode ${src}`))
    this.printed.push(src)
    return Promise.resolve(headerJpeg(fitInside(this.size, max)))
  }
}

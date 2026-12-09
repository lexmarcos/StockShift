// A photo picked from the gallery or the camera, made ready to upload.
// Phone cameras write 3–12 MB, 4000 px photos: past the API's 5 MB limit,
// slow on mobile data, and far bigger than a product photo needs. So photos
// over RESIZE_ABOVE_BYTES are scaled down in the browser to JPEG first.
// When the browser can't (old engine, image it can't decode), the original
// goes as long as it fits the limit.

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS = 8
export const RESIZE_ABOVE_BYTES = 1024 * 1024
export const MAX_PHOTO_EDGE = 2048
export const ACCEPTED_PHOTO_TYPES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
]

/** Scales an image down to fit `maxEdge` (px) and encodes it as JPEG. */
export type PhotoResizer = (file: Blob, maxEdge: number) => Promise<Blob>

export type PreparedPhoto =
  | { ok: true; blob: Blob }
  | { ok: false; message: string }

/**
 * The size that fits in a `max` × `max` box keeping the proportions; never
 * scales up.
 *
 * @example fitWithin(4000, 3000, 2048) // { width: 2048, height: 1536 }
 */
export function fitWithin(
  width: number,
  height: number,
  max: number
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function tooLarge(name: string): PreparedPhoto {
  return {
    ok: false,
    message: `A foto ${name} passa de 5 MB. Escolha uma foto menor.`,
  }
}

async function shrink(
  file: File,
  resize: PhotoResizer
): Promise<PreparedPhoto> {
  try {
    const blob = await resize(file, MAX_PHOTO_EDGE)
    if (blob.size <= MAX_PHOTO_BYTES) return { ok: true, blob }
  } catch {
    // Couldn't decode or encode here: fall back to the original below.
  }
  return file.size <= MAX_PHOTO_BYTES
    ? { ok: true, blob: file }
    : tooLarge(file.name)
}

/**
 * Checks the type and makes big photos small enough to upload.
 *
 * @example const prepared = await preparePhoto(file); if (!prepared.ok) show(prepared.message)
 */
export async function preparePhoto(
  file: File,
  resize: PhotoResizer = resizeOnCanvas
): Promise<PreparedPhoto> {
  if (!ACCEPTED_PHOTO_TYPES.includes(file.type)) {
    return {
      ok: false,
      message: `A foto ${file.name} não está em um formato aceito. Use JPEG, PNG ou WebP.`,
    }
  }
  if (file.size <= RESIZE_ABOVE_BYTES) return { ok: true, blob: file }
  return shrink(file, resize)
}

/**
 * The browser's resizer: decode (respecting the camera's rotation), draw on
 * a canvas at the fitted size, encode as JPEG 85%. Throws where the browser
 * lacks `createImageBitmap` or canvas encoding (jsdom in tests).
 */
export async function resizeOnCanvas(
  file: Blob,
  maxEdge: number
): Promise<Blob> {
  if (typeof createImageBitmap !== "function") {
    throw new Error("createImageBitmap is not available")
  }
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  })
  const size = fitWithin(bitmap.width, bitmap.height, maxEdge)
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext("2d")
  if (!context) throw new Error("no 2d canvas context")
  context.drawImage(bitmap, 0, 0, size.width, size.height)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("toBlob gave null"))),
      "image/jpeg",
      0.85
    )
  )
}

// A photo picked from the gallery or the camera, made ready to send. The
// same compressed file is read by the API's photo reader right away and
// uploaded with the product when it's saved, so it's made once, here:
// JPEG, at most 2048 px on the longest side (the model's "high" detail
// caps images there anyway), about 900 KB (sharp, quick on mobile data).
// Re-encoding also drops EXIF, GPS included. Only a JPEG already that
// small goes as it is. When the browser can't decode or encode (old
// engine, unusual image), the original goes if it fits the API's 5 MB.

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS = 8
/** What a prepared photo aims for. */
export const TARGET_PHOTO_BYTES = 900 * 1024
export const MAX_PHOTO_EDGE = 2048
/** JPEG qualities tried in order; the last is the floor. */
export const JPEG_QUALITIES: readonly number[] = [0.85, 0.77, 0.69, 0.6]
/** Each further step down in size, at the floor quality. */
const SHRINK_FACTOR = 0.8
/** Below this a product's label stops being legible: stop shrinking. */
const MIN_PHOTO_EDGE = 640
export const ACCEPTED_PHOTO_TYPES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
]

/** A decoded image, upright, that can be encoded as JPEG at any size. */
export type DecodedPhoto = {
  width: number
  height: number
  /** JPEG at `quality` (0–1), scaled down to fit `maxEdge` px. */
  encode: (maxEdge: number, quality: number) => Promise<Blob>
  close: () => void
}

/** Decodes a picked file; the browser's is `decodeOnCanvas`, tests inject one. */
export type PhotoDecoder = (file: Blob) => Promise<DecodedPhoto>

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

/** A JPEG already within size and pixels: re-encoding would only lose detail. */
function alreadyPrepared(file: File, photo: DecodedPhoto): boolean {
  return (
    file.type === "image/jpeg" &&
    file.size <= TARGET_PHOTO_BYTES &&
    Math.max(photo.width, photo.height) <= MAX_PHOTO_EDGE
  )
}

/**
 * Steps the JPEG quality down until the photo fits `TARGET_PHOTO_BYTES`;
 * at the floor quality, scales it down further. Returns the last attempt
 * even when it's still over (the upload limit is 5 MB, not 900 KB).
 *
 * @example const blob = await compress(await decodeOnCanvas(file))
 */
export async function compress(photo: DecodedPhoto): Promise<Blob> {
  let edge = Math.min(MAX_PHOTO_EDGE, Math.max(photo.width, photo.height))
  let last: Blob | null = null
  for (const quality of JPEG_QUALITIES) {
    last = await photo.encode(edge, quality)
    if (last.size <= TARGET_PHOTO_BYTES) return last
  }
  const floor = JPEG_QUALITIES[JPEG_QUALITIES.length - 1] ?? 0.6
  while (last && edge * SHRINK_FACTOR >= MIN_PHOTO_EDGE) {
    edge = Math.round(edge * SHRINK_FACTOR)
    last = await photo.encode(edge, floor)
    if (last.size <= TARGET_PHOTO_BYTES) return last
  }
  if (!last) throw new Error("no JPEG quality to try")
  return last
}

async function reencode(
  file: File,
  decode: PhotoDecoder
): Promise<Blob | null> {
  let photo: DecodedPhoto
  try {
    photo = await decode(file)
  } catch {
    return null
  }
  try {
    if (alreadyPrepared(file, photo)) return file
    return await compress(photo)
  } catch {
    return null
  } finally {
    photo.close()
  }
}

/**
 * Checks the type and makes the photo small and upright for both the
 * reading and the upload.
 *
 * @example const prepared = await preparePhoto(file); if (!prepared.ok) show(prepared.message)
 */
export async function preparePhoto(
  file: File,
  decode: PhotoDecoder = decodeOnCanvas
): Promise<PreparedPhoto> {
  if (!ACCEPTED_PHOTO_TYPES.includes(file.type)) {
    return {
      ok: false,
      message: `A foto ${file.name} não está em um formato aceito. Use JPEG, PNG ou WebP.`,
    }
  }
  const blob = await reencode(file, decode)
  if (blob && blob.size <= MAX_PHOTO_BYTES) return { ok: true, blob }
  // Couldn't decode or encode here: the original, if the API takes it.
  return file.size <= MAX_PHOTO_BYTES
    ? { ok: true, blob: file }
    : tooLarge(file.name)
}

function canvasJpeg(
  bitmap: ImageBitmap,
  maxEdge: number,
  quality: number
): Promise<Blob> {
  const size = fitWithin(bitmap.width, bitmap.height, maxEdge)
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext("2d")
  if (!context) return Promise.reject(new Error("no 2d canvas context"))
  // JPEG has no transparency: a PNG's clear pixels would turn black.
  context.fillStyle = "#fff"
  context.fillRect(0, 0, size.width, size.height)
  context.drawImage(bitmap, 0, 0, size.width, size.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("toBlob gave null"))),
      "image/jpeg",
      quality
    )
  )
}

/**
 * The browser's decoder: `createImageBitmap` applying the camera's EXIF
 * rotation, then a canvas per encode. Throws where the browser lacks
 * `createImageBitmap` (jsdom in tests).
 */
export async function decodeOnCanvas(file: Blob): Promise<DecodedPhoto> {
  if (typeof createImageBitmap !== "function") {
    throw new Error("createImageBitmap is not available")
  }
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  })
  return {
    width: bitmap.width,
    height: bitmap.height,
    encode: (maxEdge, quality) => canvasJpeg(bitmap, maxEdge, quality),
    close: () => bitmap.close(),
  }
}

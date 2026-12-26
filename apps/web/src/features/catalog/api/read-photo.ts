import { z } from "zod"

import { api } from "@/lib/api-client"
import type { PhotoReading, ReadingField } from "@/types/api"

import { netContentSchema } from "./schemas"

/**
 * The API's 503 detail when no model is configured
 * (apps/api/crates/catalog/module/src/app/error.rs `READING_NOT_CONFIGURED`):
 * the form hides the feature instead of showing an error.
 */
export const READING_NOT_CONFIGURED = "photo reading is not configured"

const readingFieldSchema: z.ZodType<ReadingField> = z.enum([
  "name",
  "net_content",
  "brand_id",
  "category_id",
  "tag_ids",
  "description",
  "barcode",
])

export const photoReadingSchema: z.ZodType<PhotoReading> = z.object({
  name: z.string().nullable(),
  net_content: netContentSchema.nullable(),
  brand_id: z.string().nullable(),
  brand_on_label: z.string().nullable(),
  category_id: z.string().nullable(),
  tag_ids: z.array(z.string()),
  description: z.string().nullable(),
  barcode: z.string().nullable(),
  uncertain: z.array(readingFieldSchema),
})

/**
 * `POST /catalog/photo-readings`, multipart field `photo`: what a vision
 * model read on the package, already checked by the API (any field may be
 * empty). Nothing is stored. 503 = not configured, 502 = the model failed,
 * 429 = 60 readings this hour.
 *
 * @example const reading = await readPhoto(compressedJpeg)
 */
export function readPhoto(photo: Blob): Promise<PhotoReading> {
  const form = new FormData()
  form.append("photo", photo)
  return api.upload("/catalog/photo-readings", form, photoReadingSchema)
}

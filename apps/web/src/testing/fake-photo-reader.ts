import { HttpResponse } from "msw"

import { problem } from "@/testing/fake-http"
import type { PhotoReading } from "@/types/api"

import { MAX_PHOTO_BYTES, sniffImage } from "./fake-catalog-product-routes"
import type { RouteCall } from "./fake-catalog-types"

/** The API's answer when no model is configured (catalog `READING_NOT_CONFIGURED`). */
const NOT_CONFIGURED = "photo reading is not configured"

const EMPTY_READING: PhotoReading = {
  name: null,
  net_content: null,
  brand_id: null,
  brand_on_label: null,
  category_id: null,
  tag_ids: [],
  description: null,
  barcode: null,
  uncertain: [],
}

/**
 * `POST /catalog/photo-readings` of FakeCatalogApi, in the API's check
 * order (apps/api/crates/catalog/module/src/app/photo_readings.rs): the
 * `photo` field (422), 5 MB (413), JPEG/PNG/WebP sniffed (415), then the
 * model. Like an API without OPENAI_API_KEY, it answers 503 "photo reading
 * is not configured" until a reading is scripted; 429 and 502 come from
 * `FakeCatalogApi.failWith("photoReading", …)`, which skips these checks.
 *
 * @example catalog.photoReader.answer({ name: "Essencial Duo", brand_on_label: "Natura" })
 */
export class FakePhotoReader {
  private scripted: PhotoReading | null = null
  /** Bytes of each photo that reached the model, oldest first. */
  readonly photosRead: Uint8Array[] = []

  /** From now on, every reading answers `reading` (unset fields empty). */
  answer(reading: Partial<PhotoReading>): this {
    this.scripted = { ...EMPTY_READING, ...reading }
    return this
  }

  async read({ form }: RouteCall): Promise<Response> {
    const photo = form?.get("photo")
    if (!photo || typeof photo === "string")
      return problem(422, "multipart field `photo` is missing")
    const bytes = new Uint8Array(await photo.arrayBuffer())
    if (bytes.length > MAX_PHOTO_BYTES)
      return problem(
        413,
        `file too large: expected at most ${MAX_PHOTO_BYTES} bytes (5 MB), got ${bytes.length}`
      )
    if (!sniffImage(bytes))
      return problem(415, "photo must be a JPEG, PNG or WebP image")
    if (!this.scripted) return problem(503, NOT_CONFIGURED)
    this.photosRead.push(bytes)
    return HttpResponse.json(this.scripted)
  }
}

import { api } from "@/lib/api-client"
import type { Photo } from "@/types/api"

import { photoSchema } from "./schemas"

/**
 * `POST /catalog/products/{id}/photos`, multipart field `file` (JPEG, PNG or
 * WebP up to 5 MB; 413/415 otherwise; 8 photos per product).
 *
 * @example const photo = await uploadPhoto(productId, file)
 */
export function uploadPhoto(productId: string, file: Blob): Promise<Photo> {
  const form = new FormData()
  form.append("file", file)
  return api.upload(
    `/catalog/products/${encodeURIComponent(productId)}/photos`,
    form,
    photoSchema
  )
}

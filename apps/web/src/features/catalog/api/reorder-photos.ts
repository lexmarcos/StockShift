import { z } from "zod"

import { api } from "@/lib/api-client"

import type { Photo, ReorderPhotosRequest } from "../types"
import { photoSchema } from "./schemas"

/**
 * `PATCH /catalog/products/{id}/photos/order`: the first photo is the cover.
 *
 * @example await reorderPhotos(productId, [cover.id, other.id])
 */
export function reorderPhotos(
  productId: string,
  photoIds: string[]
): Promise<Photo[]> {
  const body: ReorderPhotosRequest = { photo_ids: photoIds }
  return api.patch(
    `/catalog/products/${encodeURIComponent(productId)}/photos/order`,
    body,
    z.array(photoSchema)
  )
}

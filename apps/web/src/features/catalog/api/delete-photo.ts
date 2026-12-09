import { api } from "@/lib/api-client"

/**
 * `DELETE /catalog/photos/{id}`.
 *
 * @example await deletePhoto(photoId)
 */
export function deletePhoto(photoId: string): Promise<void> {
  return api.delete(`/catalog/photos/${encodeURIComponent(photoId)}`)
}

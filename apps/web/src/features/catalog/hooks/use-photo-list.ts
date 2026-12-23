import { useState } from "react"

import type { Product } from "@/types/api"

import type { PhotoItem } from "../utils/product-save-plan"
import type { PhotoList } from "./use-save-product"

/**
 * A form's photos (the product's saved ones to start with), and whether
 * she added, removed or moved any.
 *
 * @example const photos = usePhotoList(product); <PhotosField photos={photos} />
 */
export function usePhotoList(
  product?: Product
): PhotoList & { changed: boolean } {
  const [items, setItems] = useState<PhotoItem[]>(
    () =>
      product?.photos.map((photo) => ({
        kind: "saved",
        key: photo.id,
        photo,
      })) ?? []
  )
  const saved = product?.photos ?? []
  const changed =
    items.length !== saved.length ||
    items.some((item, index) => item.key !== saved[index]?.id)
  return {
    items,
    changed,
    set: (update) => setItems((current) => update(current)),
  }
}

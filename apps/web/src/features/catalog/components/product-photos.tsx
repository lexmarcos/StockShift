import type { Photo } from "@/types/api"

import { photoSrc } from "./product-thumb"

const HEIGHT = 240

/**
 * The product's photos in a row that scrolls sideways and snaps, cover
 * first. Each `<img>` carries its real width/height, so the row keeps its
 * height before the bytes arrive; the ones off-screen load lazily.
 *
 * @example <ProductPhotos photos={product.photos} productName={product.name} />
 */
export function ProductPhotos({
  photos,
  productName,
}: {
  photos: readonly Photo[]
  productName: string
}) {
  if (photos.length === 0) return null
  return (
    <ul
      aria-label="Fotos"
      className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0"
    >
      {photos.map((photo, index) => (
        <li key={photo.id} className="shrink-0 snap-start">
          <img
            src={photoSrc(photo)}
            alt={
              index === 0 ? productName : `${productName}, foto ${index + 1}`
            }
            width={photo.width}
            height={photo.height}
            loading={index === 0 ? "eager" : "lazy"}
            decoding="async"
            className="w-auto max-w-[80vw] rounded-2xl bg-muted object-cover"
            style={{ height: HEIGHT }}
          />
        </li>
      ))}
    </ul>
  )
}

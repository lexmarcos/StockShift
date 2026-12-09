import { PackageIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { env } from "@/config/env"
import { cn } from "@/lib/utils"
import type { Photo } from "@/types/api"

/**
 * Where the browser fetches a photo: the API's `url` behind the same-origin
 * prefix (`/api/catalog/photos/{id}`), with the session cookie.
 *
 * @example photoSrc(photo) // "/api/catalog/photos/p-1"
 */
export function photoSrc(photo: Pick<Photo, "url">): string {
  return `${env.apiUrl}${photo.url}`
}

type ProductThumbProps = {
  photo: Photo | null
  /** Rendered size in px (square); also the img's width/height, so nothing shifts. */
  size: number
  className?: string
}

/**
 * A product's cover in a square, cropped to fill; a quiet box with a
 * package icon when it has no photo. Decorative (the name sits next to it).
 *
 * @example <ProductThumb photo={product.cover_photo} size={56} />
 */
export function ProductThumb({ photo, size, className }: ProductThumbProps) {
  const box = cn("shrink-0 overflow-hidden rounded-xl bg-muted", className)
  if (!photo) {
    return (
      <span
        aria-hidden
        className={cn(box, "flex items-center justify-center")}
        style={{ width: size, height: size }}
      >
        <HugeiconsIcon
          icon={PackageIcon}
          className="size-5 text-muted-foreground"
        />
      </span>
    )
  }
  return (
    <img
      src={photoSrc(photo)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      className={cn(box, "object-cover")}
    />
  )
}

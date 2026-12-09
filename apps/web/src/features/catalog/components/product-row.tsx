import { Link } from "react-router"

import { paths } from "@/config/paths"
import type { ProductSummary } from "@/types/api"

import { formatPriceRange } from "../utils/money"
import { ProductThumb } from "./product-thumb"

/** "Natura · Perfumes", whichever of the two the product has. */
function productMeta(product: ProductSummary): string {
  return [product.brand?.name, product.category?.name]
    .filter(Boolean)
    .join(" · ")
}

/**
 * One product in the list: the whole row opens it. Cover, name, brand and
 * category, price (or range) aligned right, and "Arquivado" in words.
 *
 * @example <ProductRow product={summary} />
 */
export function ProductRow({ product }: { product: ProductSummary }) {
  const meta = productMeta(product)
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.catalog.product.getHref(product.id)}
        className="flex min-h-18 items-center gap-3 px-4 py-3 transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"
      >
        <ProductThumb photo={product.cover_photo ?? null} size={56} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-base font-medium">
            {product.name}
          </span>
          {meta && (
            <span className="truncate text-sm text-muted-foreground">
              {meta}
            </span>
          )}
          {product.archived && (
            <span className="text-sm font-medium">Arquivado</span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base tabular-nums">
            {formatPriceRange(product.price_min_cents, product.price_max_cents)}
          </span>
          {product.variant_count > 1 && (
            <span className="text-sm text-muted-foreground">
              {product.variant_count} variações
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}

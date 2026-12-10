import type { ReactNode } from "react"
import { Link } from "react-router"

import { paths } from "@/config/paths"
import type { ProductSummary } from "@/types/api"
import { formatPriceRange } from "@/utils/money"

import { categoryPhrase } from "../utils/category-options"
import { ProductThumb } from "./product-thumb"

/** Spaces inside one part never break: the line wraps only between parts. */
function unbroken(part: string): string {
  return part.replaceAll(" ", "\u00a0")
}

/**
 * "Natura · Perfume Masculino", whichever of the two the product has. On a
 * narrow phone it wraps after the brand ("Natura ·" / "Perfume Masculino")
 * instead of cutting the category, which is what she reads the line for.
 */
function productMeta(product: ProductSummary): string {
  const category = product.category ? categoryPhrase(product.category) : null
  return [product.brand?.name, category]
    .filter((part): part is string => Boolean(part))
    .map(unbroken)
    .join("\u00a0· ")
}

/** "2 variações · Arquivado": quiet facts about the product itself. */
function productNotes(product: ProductSummary): string {
  const notes = []
  if (product.variant_count > 1)
    notes.push(`${product.variant_count} variações`)
  if (product.archived) notes.push("Arquivado")
  return notes.join(" · ")
}

/**
 * One product in the list: the whole row opens it. Left: cover, name (two
 * lines at most), "Natura · Perfume Masculino" (wrapping between brand and category, never
 * inside them), and "N
 * variações" / "Arquivado" as quiet text. Right, aligned in tabular
 * figures: the price (or range) and, under it, `stock` — the stock line the
 * route composes in from inventory (nothing when it gives none).
 *
 * @example <ProductRow product={summary} stock={<ProductStockLine … />} />
 */
export function ProductRow(props: {
  product: ProductSummary
  stock?: ReactNode
}) {
  const { product } = props
  const meta = productMeta(product)
  const notes = productNotes(product)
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
            <span className="line-clamp-2 text-sm wrap-break-word text-muted-foreground">
              {meta}
            </span>
          )}
          {notes && (
            <span className="text-sm text-muted-foreground">{notes}</span>
          )}
        </span>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          {/* Below md, as narrow as its widest unbreakable part: a range
              becomes "R$ 69,90 a" / "R$ 159,90", so on a phone it takes one
              price's width and the name and brand · category keep their room. */}
          <span className="w-min text-base tabular-nums md:w-auto">
            {formatPriceRange(product.price_min_cents, product.price_max_cents)}
          </span>
          {props.stock}
        </div>
      </Link>
    </li>
  )
}

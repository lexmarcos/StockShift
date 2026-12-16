import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { useFormContext, useFormState, useWatch } from "react-hook-form"
import { Link } from "react-router"

import { paths } from "@/config/paths"
import { useDebounced } from "@/hooks/use-debounced"
import type { ProductSummary } from "@/types/api"

import { getProductsNamedQueryOptions } from "../api/get-products-named"
import {
  MAX_PRODUCT_NAME_LENGTH,
  type ProductFormValues,
} from "../utils/product-form"

/** Enough to recognize the product; the list has the rest. */
const MAX_SHOWN = 3

/** "Kaiak Aventura · Natura (arquivado)". */
function productText(product: ProductSummary): string {
  const brand = product.brand ? ` · ${product.brand.name}` : ""
  return `${product.name}${brand}${product.archived ? " (arquivado)" : ""}`
}

/**
 * Other products with the name being typed, once she pauses. A product
 * being edited isn't checked until its name changes.
 */
function useProductsWithThisName(ownId: string | null): ProductSummary[] {
  const { control } = useFormContext<ProductFormValues>()
  const { defaultValues } = useFormState({ control })
  const name = useWatch({ control, name: "name" }).trim()
  const settled = useDebounced(name)
  const worthAsking =
    settled !== "" &&
    settled.length <= MAX_PRODUCT_NAME_LENGTH &&
    settled !== defaultValues?.name
  const { data } = useQuery({
    ...getProductsNamedQueryOptions(settled),
    enabled: worthAsking,
  })
  // Until she pauses again, the answer is about what she had typed before.
  if (!worthAsking || settled !== name) return []
  return (data ?? []).filter((product) => product.id !== ownId)
}

/**
 * The line under "Nome" when another product already has it, with a link to
 * each: the same product registered twice splits its stock in two. Only a
 * notice (two brands may share a name), and silent when the check fails.
 * `ownId` is the product this form saved or edits.
 *
 * @example const sameName = useSameNameNote(productId)
 */
export function useSameNameNote(
  ownId: string | null
): ((id: string) => ReactNode) | undefined {
  const products = useProductsWithThisName(ownId)
  if (products.length === 0) return undefined
  return (id) => (
    <div id={id} className="text-sm">
      <output className="font-medium">
        Você já tem um produto com este nome:
      </output>
      <ul>
        {products.slice(0, MAX_SHOWN).map((product) => (
          <li key={product.id}>
            <Link
              to={paths.catalog.product.getHref(product.id)}
              className="inline-flex min-h-11 items-center text-link underline-offset-4 hover:underline"
            >
              {productText(product)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

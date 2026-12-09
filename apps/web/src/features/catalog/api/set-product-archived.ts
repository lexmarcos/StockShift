import { api } from "@/lib/api-client"
import type { Product } from "@/types/api"

import { productSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

export type ProductArchiveVariables = { productId: string; archived: boolean }

/**
 * `POST /catalog/products/{id}/archive` or `/unarchive`. Products are
 * archived, never deleted: they'll carry stock and sales history.
 *
 * @example await setProductArchived({ productId, archived: true })
 */
export function setProductArchived({
  productId,
  archived,
}: ProductArchiveVariables): Promise<Product> {
  const action = archived ? "archive" : "unarchive"
  return api.postFor(
    `/catalog/products/${encodeURIComponent(productId)}/${action}`,
    undefined,
    productSchema
  )
}

/** @example useSetProductArchived().mutate({ productId, archived: true }) */
export function useSetProductArchived({
  mutationConfig,
}: {
  mutationConfig?: CatalogMutationConfig<Product, ProductArchiveVariables>
} = {}) {
  return useCatalogMutation(setProductArchived, mutationConfig)
}

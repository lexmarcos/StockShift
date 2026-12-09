import { api } from "@/lib/api-client"

import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/**
 * `DELETE /catalog/categories/{id}`: only one without products or
 * subcategories (409 otherwise).
 *
 * @example await deleteCategory(id)
 */
export function deleteCategory(id: string): Promise<void> {
  return api.delete(`/catalog/categories/${encodeURIComponent(id)}`)
}

/** @example useDeleteCategory({ mutationConfig: { onSuccess: close } }).mutate(id) */
export function useDeleteCategory({
  mutationConfig,
}: { mutationConfig?: CatalogMutationConfig<void, string> } = {}) {
  return useCatalogMutation(deleteCategory, mutationConfig)
}

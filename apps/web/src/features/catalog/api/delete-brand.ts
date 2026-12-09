import { api } from "@/lib/api-client"

import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/**
 * `DELETE /catalog/brands/{id}`: only a brand no product uses (409 otherwise).
 *
 * @example await deleteBrand(id)
 */
export function deleteBrand(id: string): Promise<void> {
  return api.delete(`/catalog/brands/${encodeURIComponent(id)}`)
}

/** @example useDeleteBrand({ mutationConfig: { onSuccess: close } }).mutate(id) */
export function useDeleteBrand({
  mutationConfig,
}: { mutationConfig?: CatalogMutationConfig<void, string> } = {}) {
  return useCatalogMutation(deleteBrand, mutationConfig)
}

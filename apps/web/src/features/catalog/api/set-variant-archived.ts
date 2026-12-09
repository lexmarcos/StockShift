import { api } from "@/lib/api-client"
import type { Variant } from "@/types/api"

import { variantSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

export type VariantArchiveVariables = { variantId: string; archived: boolean }

/**
 * `POST /catalog/variants/{id}/archive` or `/unarchive` (409 when it's the
 * product's last active variant).
 *
 * @example await setVariantArchived({ variantId, archived: true })
 */
export function setVariantArchived({
  variantId,
  archived,
}: VariantArchiveVariables): Promise<Variant> {
  const action = archived ? "archive" : "unarchive"
  return api.postFor(
    `/catalog/variants/${encodeURIComponent(variantId)}/${action}`,
    undefined,
    variantSchema
  )
}

/** @example useSetVariantArchived().mutate({ variantId, archived: true }) */
export function useSetVariantArchived({
  mutationConfig,
}: {
  mutationConfig?: CatalogMutationConfig<Variant, VariantArchiveVariables>
} = {}) {
  return useCatalogMutation(setVariantArchived, mutationConfig)
}

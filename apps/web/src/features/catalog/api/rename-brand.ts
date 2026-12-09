import { api } from "@/lib/api-client"
import type { Brand, NameRequest } from "@/types/api"

import type { BrandInput } from "./get-brands"
import { brandSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

export type RenameVariables<T> = { id: string; input: T }

/**
 * `PATCH /catalog/brands/{id}` (409 when another brand has the name).
 *
 * @example await renameBrand({ id, input: { name: "Natura" } })
 */
export function renameBrand({
  id,
  input,
}: RenameVariables<BrandInput>): Promise<Brand> {
  const body: NameRequest = { name: input.name }
  return api.patch(
    `/catalog/brands/${encodeURIComponent(id)}`,
    body,
    brandSchema
  )
}

/** @example useRenameBrand().mutate({ id, input: { name } }) */
export function useRenameBrand({
  mutationConfig,
}: {
  mutationConfig?: CatalogMutationConfig<Brand, RenameVariables<BrandInput>>
} = {}) {
  return useCatalogMutation(renameBrand, mutationConfig)
}

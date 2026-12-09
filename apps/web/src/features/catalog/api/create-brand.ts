import { api } from "@/lib/api-client"
import type { Brand, NameRequest } from "@/types/api"

import type { BrandInput } from "./get-brands"
import { brandSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/**
 * `POST /catalog/brands` (409 when the name exists, case-insensitive).
 *
 * @example await createBrand({ name: "Natura" })
 */
export function createBrand(input: BrandInput): Promise<Brand> {
  const body: NameRequest = { name: input.name }
  return api.postFor("/catalog/brands", body, brandSchema)
}

/** @example useCreateBrand({ mutationConfig: { onSuccess: close } }).mutate({ name }) */
export function useCreateBrand({
  mutationConfig,
}: { mutationConfig?: CatalogMutationConfig<Brand, BrandInput> } = {}) {
  return useCatalogMutation(createBrand, mutationConfig)
}

import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Brand } from "@/types/api"

import { brandSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/** What "Adicionar marcas sugeridas" adds (the API's list; named on screen). */
export const SUGGESTED_BRANDS = ["Avon", "Natura", "O Boticário", "Eudora"]

/**
 * `POST /catalog/brands/suggested`: adds the suggested brands that are
 * missing (idempotent) and answers the full list.
 *
 * @example const brands = await addSuggestedBrands()
 */
export function addSuggestedBrands(): Promise<Brand[]> {
  return api.postFor(
    "/catalog/brands/suggested",
    undefined,
    z.array(brandSchema)
  )
}

/** @example useAddSuggestedBrands().mutate() */
export function useAddSuggestedBrands({
  mutationConfig,
}: { mutationConfig?: CatalogMutationConfig<Brand[], void> } = {}) {
  return useCatalogMutation(addSuggestedBrands, mutationConfig)
}

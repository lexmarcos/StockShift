import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CategoryNode } from "@/types/api"

import { categoryNodeSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/** The top level of the API's suggested set (named on screen). */
export const SUGGESTED_CATEGORIES = [
  "Perfumes",
  "Hidratantes",
  "Maquiagem",
  "Cabelos",
  "Sabonetes",
  "Infantil",
]

/**
 * `POST /catalog/categories/suggested`: adds the missing suggested
 * categories and subcategories (idempotent), answers the full tree.
 *
 * @example const tree = await addSuggestedCategories()
 */
export function addSuggestedCategories(): Promise<CategoryNode[]> {
  return api.postFor(
    "/catalog/categories/suggested",
    undefined,
    z.array(categoryNodeSchema)
  )
}

/** @example useAddSuggestedCategories().mutate() */
export function useAddSuggestedCategories({
  mutationConfig,
}: { mutationConfig?: CatalogMutationConfig<CategoryNode[], void> } = {}) {
  return useCatalogMutation(addSuggestedCategories, mutationConfig)
}

import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CategoryNode, CreateCategoryRequest } from "@/types/api"

import { catalogNameSchema } from "./get-brands"
import { categoryNodeSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

export const categoryInputSchema = z.object({ name: catalogNameSchema })
export type CategoryInput = z.infer<typeof categoryInputSchema>

export type CreateCategoryVariables = {
  input: CategoryInput
  /** The category a subcategory goes under; absent for a top-level one. */
  parentId?: string
}

/**
 * `POST /catalog/categories`: a category, or a subcategory under `parentId`
 * (422 when the parent is itself a subcategory: two levels at most).
 *
 * @example await createCategory({ input: { name: "Feminino" }, parentId: perfumes.id })
 */
export function createCategory({
  input,
  parentId,
}: CreateCategoryVariables): Promise<CategoryNode> {
  const body: CreateCategoryRequest = { name: input.name }
  if (parentId) body.parent_id = parentId
  return api.postFor("/catalog/categories", body, categoryNodeSchema)
}

/** @example useCreateCategory().mutate({ input: { name } }) */
export function useCreateCategory({
  mutationConfig,
}: {
  mutationConfig?: CatalogMutationConfig<CategoryNode, CreateCategoryVariables>
} = {}) {
  return useCatalogMutation(createCategory, mutationConfig)
}

import { api } from "@/lib/api-client"
import type { CategoryNode, NameRequest } from "@/types/api"

import type { CategoryInput } from "./create-category"
import type { RenameVariables } from "./rename-brand"
import { categoryNodeSchema } from "./schemas"
import {
  useCatalogMutation,
  type CatalogMutationConfig,
} from "./use-catalog-mutation"

/**
 * `PATCH /catalog/categories/{id}` `{ name }` (409 when a sibling has the
 * name). Answers the renamed node (assumption: the contract says only 200).
 *
 * @example await renameCategory({ id, input: { name: "Perfumaria" } })
 */
export function renameCategory({
  id,
  input,
}: RenameVariables<CategoryInput>): Promise<CategoryNode> {
  const body: NameRequest = { name: input.name }
  return api.patch(
    `/catalog/categories/${encodeURIComponent(id)}`,
    body,
    categoryNodeSchema
  )
}

/** @example useRenameCategory().mutate({ id, input: { name } }) */
export function useRenameCategory({
  mutationConfig,
}: {
  mutationConfig?: CatalogMutationConfig<
    CategoryNode,
    RenameVariables<CategoryInput>
  >
} = {}) {
  return useCatalogMutation(renameCategory, mutationConfig)
}

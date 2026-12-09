import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Store } from "@/types/api"

import { storeSchema } from "./schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/** RECONCILE AT MERGE: assumed like catalog names (the contract gives no limit). */
export const MAX_STORE_NAME_LENGTH = 60

export const storeNameInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Informe o nome da loja.")
    .max(
      MAX_STORE_NAME_LENGTH,
      `Use no máximo ${MAX_STORE_NAME_LENGTH} caracteres.`
    ),
})

export type StoreNameInput = z.infer<typeof storeNameInputSchema>

/** `POST /stores` (409 when the name exists, ignoring case). */
export function createStore(input: StoreNameInput): Promise<Store> {
  return api.postFor("/stores", { name: input.name }, storeSchema)
}

/** @example useCreateStore({ mutationConfig: { onSuccess: close } }).mutate({ name }) */
export function useCreateStore({
  mutationConfig,
}: { mutationConfig?: InventoryMutationConfig<Store, StoreNameInput> } = {}) {
  return useInventoryMutation(createStore, mutationConfig)
}

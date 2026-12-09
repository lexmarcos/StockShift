import { api } from "@/lib/api-client"

import type { Entry, NewEntryRequest } from "../types"
import { entrySchema } from "./schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/**
 * `POST /stock/entries`. The same idempotency key again answers 200 with the
 * entry already recorded, so a retry after a lost answer never duplicates
 * units.
 */
export function createEntry(request: NewEntryRequest): Promise<Entry> {
  return api.postFor("/stock/entries", request, entrySchema)
}

/** @example useCreateEntry({ mutationConfig: { onSuccess: open } }).mutate(request) */
export function useCreateEntry({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Entry, NewEntryRequest>
} = {}) {
  return useInventoryMutation(createEntry, mutationConfig)
}

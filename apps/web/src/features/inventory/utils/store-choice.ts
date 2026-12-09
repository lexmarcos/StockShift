import { z } from "zod"

import type { Store } from "@/types/api"

import { readSaved, writeSaved, type KeyValueStorage } from "./saved-json"

/** The picker's "Todas as lojas". */
export const ALL_STORES = "all"

/** A store's id, or every store she reaches. */
export type StoreChoice = string

function choiceKey(userId: string): string {
  return `stockshift:stock-store:${userId}`
}

/**
 * Whether "Todas as lojas" makes sense: two or more stores in use. The
 * contract's owners reach every store (both of hers); a seller with one
 * store has nothing to add up. `MeResponse` doesn't say who owns the
 * company, so the count decides.
 */
export function offersAllStores(stores: readonly Store[]): boolean {
  return stores.filter((store) => !store.archived).length > 1
}

/**
 * The store the stock screens open on: the one picked last on this device
 * if it's still there, else "Todas as lojas" when offered, else the first
 * store. Null when she reaches no store in use.
 *
 * @example resolveStoreChoice(saved, stores) // "store-1"
 */
export function resolveStoreChoice(
  saved: string | null,
  stores: readonly Store[]
): StoreChoice | null {
  const active = stores.filter((store) => !store.archived)
  const all = offersAllStores(stores)
  if (saved === ALL_STORES && all) return ALL_STORES
  if (saved && active.some((store) => store.id === saved)) return saved
  if (all) return ALL_STORES
  return active[0]?.id ?? null
}

export function readStoreChoice(
  storage: KeyValueStorage,
  userId: string
): string | null {
  return readSaved(storage, choiceKey(userId), z.string())
}

export function saveStoreChoice(
  storage: KeyValueStorage,
  userId: string,
  choice: StoreChoice
): void {
  writeSaved(storage, choiceKey(userId), choice)
}

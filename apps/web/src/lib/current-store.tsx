import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import { z } from "zod"

import {
  deviceStorage,
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import { activeStores } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

// The store she is working in ("Loja: Natal"). UX state, not security: the
// API limits every read and write to her stores whatever is chosen here. It
// lives on this device, per person (another user on the same phone starts
// without it), never in the session. Only the signed-in shell and the
// screens import this module, so it adds nothing to the login's JS. A login
// keeps the remembered store: the picker asks only when there is none.

/**
 * What the shell does with the stores she reaches:
 * - `chosen`: a store to work in (the one remembered, or her only one);
 * - `choose`: two or more and none remembered (or the remembered one is no
 *   longer hers: archived, membership removed), so she picks;
 * - `none`: no store in use (a seller without a store, an owner before the
 *   first one): screens work as they would without stores.
 */
export type CurrentStoreState =
  | { kind: "chosen"; store: Store }
  | { kind: "choose" }
  | { kind: "none" }

/**
 * The current store from the remembered id and the stores she reaches.
 *
 * @example resolveCurrentStore("store-natal", stores) // { kind: "chosen", store: natal }
 */
export function resolveCurrentStore(
  savedId: string | null,
  stores: readonly Store[]
): CurrentStoreState {
  const active = activeStores(stores)
  const saved = active.find((store) => store.id === savedId)
  if (saved) return { kind: "chosen", store: saved }
  const [only] = active
  if (active.length === 1 && only) return { kind: "chosen", store: only }
  return active.length === 0 ? { kind: "none" } : { kind: "choose" }
}

/** The device key of `userId`'s current store. */
export function currentStoreKey(userId: string): string {
  return `stockshift:current-store:${userId}`
}

/** Drops `userId`'s remembered store (a stale or vanished one). */
function forgetCurrentStore(userId: string, storage: KeyValueStorage): void {
  removeSaved(storage, currentStoreKey(userId))
}

export function readCurrentStoreId(
  storage: KeyValueStorage,
  userId: string
): string | null {
  return readSaved(storage, currentStoreKey(userId), z.string())
}

/** Remembers `storeId` as her current store on this device. */
export function saveCurrentStoreId(
  storage: KeyValueStorage,
  userId: string,
  storeId: string
): void {
  writeSaved(storage, currentStoreKey(userId), storeId)
}

/**
 * The shell's side: the state for her stores, and `choose` to pick one.
 * Keeps the device copy in step: an only store is remembered (so a second
 * store created later doesn't ask again), a stale one is forgotten.
 *
 * @example const { state, choose } = useCurrentStoreState(user.user_id, stores.data)
 */
export function useCurrentStoreState(
  userId: string,
  stores: readonly Store[],
  storage: KeyValueStorage = deviceStorage()
) {
  const [savedId, setSavedId] = useState(() =>
    readCurrentStoreId(storage, userId)
  )
  const state = resolveCurrentStore(savedId, stores)
  const chosenId = state.kind === "chosen" ? state.store.id : null
  // Adopt what the stores decided (her only store; nothing for a stale id)
  // during render, React's way to adjust state to new props: an effect
  // would render the old choice once more first.
  if (chosenId !== savedId) setSavedId(chosenId)
  useEffect(() => {
    if (chosenId === null) forgetCurrentStore(userId, storage)
    else saveCurrentStoreId(storage, userId, chosenId)
  }, [chosenId, storage, userId])
  const choose = useCallback((storeId: string) => setSavedId(storeId), [])
  return { state, choose }
}

/** What screens read: see `useCurrentStore`. */
export type CurrentStore = {
  /** The store she is working in; null only when she has no store in use. */
  store: Store | null
  /** Her stores in use (not archived), by name: what she can switch to. */
  stores: readonly Store[]
  /** Switches the current store (an id from `stores`; anything else is ignored). */
  setStore: (storeId: string) => void
}

const CurrentStoreContext = createContext<CurrentStore | null>(null)

/**
 * Provided by the shell once the stores are known and, with two or more,
 * one is chosen. Tests of a lone screen wrap it in this.
 *
 * @example <CurrentStoreProvider value={{ store, stores, setStore }}><Screen /></CurrentStoreProvider>
 */
export function CurrentStoreProvider({
  value,
  children,
}: {
  value: CurrentStore
  children: ReactNode
}) {
  return <CurrentStoreContext value={value}>{children}</CurrentStoreContext>
}

/**
 * The store she is working in, for every store-scoped screen (stock,
 * entries, write-offs, transfers, counts, the product list's stock line;
 * sales next): the default store of what she does. Only under the
 * signed-in shell, which never renders a screen before it is known.
 *
 * @example const { store, stores, setStore } = useCurrentStore()
 */
export function useCurrentStore(): CurrentStore {
  const current = useContext(CurrentStoreContext)
  if (current === null)
    throw new Error(
      "useCurrentStore() needs a CurrentStoreProvider (the signed-in shell provides one); got none"
    )
  return current
}

/** Like `useCurrentStore`, but null outside the shell (`Page` on `/conta/senha`). */
export function useCurrentStoreIfAny(): CurrentStore | null {
  return useContext(CurrentStoreContext)
}

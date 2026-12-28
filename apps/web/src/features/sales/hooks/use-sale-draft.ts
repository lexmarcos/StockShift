import { useCallback, useMemo, useState } from "react"

import {
  useSavedDraft,
  useSavedElsewhere,
  type ChangeDraft,
  type SettleDraft,
} from "@/hooks/use-saved-draft"
import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  loadSaleDraft,
  newSaleDraft,
  savedSaleDraft,
  saveSaleDraft,
  startSaleIn,
  type SaleDraft,
} from "../utils/sale-draft"

export type ChangeSaleDraft = ChangeDraft<SaleDraft>
export type SettleSaleDraft = SettleDraft<SaleDraft>

/**
 * The sale being made, saved on the device (see `utils/sale-draft.ts`).
 * Each change is saved before `change` returns, not after the next render:
 * a card charge's key must be on the device before its request goes out,
 * and "InfinitePay was opened" before the phone leaves the app. `finish`
 * starts the next sale clean, with a new idempotency key. A draft with
 * nothing in it opens on `currentStoreId` (`startSaleIn`).
 *
 * InfinitePay may come back in another tab of this browser, which then
 * goes on with the same draft: coming back on screen, this one takes what
 * was saved last.
 *
 * `settle` is for an answer that may come once this screen is gone, and
 * another one or another tab went on: it edits what is on the device, not
 * what this screen last showed, and nothing once the draft it was about
 * was finished.
 *
 * @example const { draft, change, finish } = useSaleDraft(user.user_id, store.id)
 */
export function useSaleDraft(
  userId: string,
  currentStoreId: string | null,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const shelf = useMemo(
    () => ({
      read: () => savedSaleDraft(store, userId),
      load: () => loadSaleDraft(store, userId),
      write: (draft: SaleDraft) => saveSaleDraft(store, userId, draft),
    }),
    [store, userId]
  )
  const { draft, change, settle } = useSavedDraft(shelf, (started) =>
    startSaleIn(started, currentStoreId)
  )
  const finish = useCallback(
    () => change(() => startSaleIn(newSaleDraft(), currentStoreId)),
    [change, currentStoreId]
  )
  return { draft, change, settle, finish }
}

/**
 * The sale being made on this device, only to read ("Início"): follows what
 * an answer, or another tab, does to it.
 *
 * @example const draft = useSavedSaleDraft(user.user_id)
 */
export function useSavedSaleDraft(userId: string): SaleDraft | null {
  const [draft, setDraft] = useState(() =>
    savedSaleDraft(deviceStorage(), userId)
  )
  useSavedElsewhere(() => setDraft(savedSaleDraft(deviceStorage(), userId)))
  return draft
}

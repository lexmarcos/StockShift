import { useCallback, useEffect, useRef, useState } from "react"

import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  loadSaleDraft,
  newSaleDraft,
  savedSaleDraft,
  saveSaleDraft,
  startSaleIn,
  type SaleDraft,
} from "../utils/sale-draft"

export type ChangeSaleDraft = (edit: (draft: SaleDraft) => SaleDraft) => void

/**
 * Changes the saved draft only while `key` is still its key; answers with
 * the draft as it is now, or null when that sale is no longer the one here.
 */
export type SettleSaleDraft = (
  key: string,
  edit: (draft: SaleDraft) => SaleDraft
) => SaleDraft | null

/** Told to this page's other draft holders (`storage` only reaches other tabs). */
const SETTLED = "stockshift:sale-draft-settled"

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
  const [draft, setDraft] = useState(() =>
    startSaleIn(loadSaleDraft(store, userId), currentStoreId)
  )
  const latest = useRef(draft)
  const show = useCallback((next: SaleDraft) => {
    latest.current = next
    setDraft(next)
  }, [])
  const change: ChangeSaleDraft = useCallback(
    (edit) => {
      const next = edit(latest.current)
      saveSaleDraft(store, userId, next)
      show(next)
    },
    [store, userId, show]
  )
  const settle: SettleSaleDraft = useCallback(
    (key, edit) => {
      const saved = savedSaleDraft(store, userId) ?? latest.current
      if (saved.idempotencyKey !== key) return null
      const next = edit(saved)
      saveSaleDraft(store, userId, next)
      show(next)
      window.dispatchEvent(new Event(SETTLED))
      return next
    },
    [store, userId, show]
  )
  const finish = useCallback(
    () => change(() => startSaleIn(newSaleDraft(), currentStoreId)),
    [change, currentStoreId]
  )
  useSavedElsewhere(() => {
    const saved = savedSaleDraft(store, userId)
    if (!saved) return
    // An empty one may still name the store she was in before switching.
    const next = startSaleIn(saved, currentStoreId)
    const same = JSON.stringify(next) === JSON.stringify(latest.current)
    if (!same) show(next)
  })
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

/** Calls `adopt` when this page is back on screen, or another tab or an answer saved something. */
function useSavedElsewhere(adopt: () => void): void {
  const run = useRef(adopt)
  useEffect(() => {
    run.current = adopt
  })
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") run.current()
    }
    document.addEventListener("visibilitychange", check)
    window.addEventListener("storage", check)
    window.addEventListener(SETTLED, check)
    return () => {
      document.removeEventListener("visibilitychange", check)
      window.removeEventListener("storage", check)
      window.removeEventListener(SETTLED, check)
    }
  }, [])
}

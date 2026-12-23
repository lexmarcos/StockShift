import { useCallback, useEffect, useState } from "react"

import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  clearEntryDraft,
  loadEntryDraft,
  newEntryDraft,
  saveEntryDraft,
  startEntryIn,
  type EntryDraft,
} from "../utils/entry-draft"

/**
 * The entry being typed, saved on the device after every change (see
 * `utils/entry-draft.ts`). `finish` drops it once the API recorded it, so
 * the next entry starts clean with a new idempotency key; after a recorded
 * entry its "Sem cadastro" codes stay for the next one (the items were set
 * aside, still to be registered), a discard drops them too. A draft without
 * lines opens on `currentStoreId` (`startEntryIn`).
 *
 * @example const { draft, change, finish } = useEntryDraft(user.user_id, store.id); finish({ keepMissedCodes: true })
 */
export function useEntryDraft(
  userId: string,
  currentStoreId: string | null,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const [draft, setDraft] = useState(() =>
    startEntryIn(loadEntryDraft(store, userId), currentStoreId)
  )
  useEffect(() => {
    saveEntryDraft(store, userId, draft)
  }, [store, userId, draft])
  const change = useCallback(
    (edit: (current: EntryDraft) => EntryDraft) => setDraft(edit),
    []
  )
  const finish = useCallback(
    (options: { keepMissedCodes: boolean }) => {
      clearEntryDraft(store, userId)
      setDraft((done) => ({
        ...newEntryDraft(),
        missedCodes: options.keepMissedCodes ? done.missedCodes : [],
      }))
    },
    [store, userId]
  )
  return { draft, change, finish, storage: store }
}

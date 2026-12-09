import { useCallback, useEffect, useState } from "react"

import {
  clearEntryDraft,
  loadEntryDraft,
  newEntryDraft,
  saveEntryDraft,
  type EntryDraft,
} from "../utils/entry-draft"
import { deviceStorage, type KeyValueStorage } from "../utils/saved-json"

/**
 * The entry being typed, saved on the device after every change (see
 * `utils/entry-draft.ts`). `finish` drops it once the API recorded it, so
 * the next entry starts clean with a new idempotency key.
 *
 * @example const { draft, change, finish } = useEntryDraft(user.user_id)
 */
export function useEntryDraft(
  userId: string,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const [draft, setDraft] = useState(() => loadEntryDraft(store, userId))
  useEffect(() => {
    saveEntryDraft(store, userId, draft)
  }, [store, userId, draft])
  const change = useCallback(
    (edit: (current: EntryDraft) => EntryDraft) => setDraft(edit),
    []
  )
  const finish = useCallback(() => {
    clearEntryDraft(store, userId)
    setDraft(newEntryDraft())
  }, [store, userId])
  return { draft, change, finish, storage: store }
}

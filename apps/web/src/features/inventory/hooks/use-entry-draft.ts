import { useCallback, useMemo, useState } from "react"

import { useOnScreen } from "@/hooks/use-on-screen"
import {
  useSavedDraft,
  type ChangeDraft,
  type SettleDraft,
} from "@/hooks/use-saved-draft"
import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  editEntry,
  loadEntryDraft,
  newEntryDraft,
  saveEntryDraft,
  savedEntryDraft,
  startEntryIn,
  type EntryDraft,
} from "../utils/entry-draft"

export type ChangeEntryDraft = ChangeDraft<EntryDraft>
export type SettleEntryDraft = SettleDraft<EntryDraft>

/**
 * The entry being typed, saved on the device with each change (see
 * `utils/entry-draft.ts`, `hooks/use-saved-draft.ts`). `discard` starts a
 * clean one, with a new idempotency key; a recorded one is settled by its
 * answer (`useSubmitEntry`). A draft without lines opens on
 * `currentStoreId` (`startEntryIn`).
 *
 * A lookup that ends once she left changes nothing: "Produto novo" writes
 * this same draft meanwhile (`addRegisteredToSavedEntry`). Nor does one
 * that ends with the entry on its way change what was sent (`editEntry`).
 *
 * @example const { draft, change, settle, discard } = useEntryDraft(user.user_id, store.id)
 */
export function useEntryDraft(
  userId: string,
  currentStoreId: string | null,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const shelf = useMemo(
    () => ({
      read: () => savedEntryDraft(store, userId),
      load: () => loadEntryDraft(store, userId),
      write: (draft: EntryDraft) => saveEntryDraft(store, userId, draft),
    }),
    [store, userId]
  )
  const saved = useSavedDraft(shelf, (started) =>
    startEntryIn(started, currentStoreId)
  )
  const onScreen = useOnScreen()
  const { change: write } = saved
  const change: ChangeEntryDraft = useCallback(
    (edit) => {
      if (onScreen.current) write((draft) => editEntry(draft, edit))
    },
    [write, onScreen]
  )
  const discard = useCallback(
    () => change(() => startEntryIn(newEntryDraft(), currentStoreId)),
    [change, currentStoreId]
  )
  return {
    draft: saved.draft,
    change,
    settle: saved.settle,
    discard,
    storage: store,
  }
}

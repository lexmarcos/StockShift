import { useCallback, useMemo, useState } from "react"

import { useOnScreen } from "@/hooks/use-on-screen"
import {
  useSavedDraft,
  type ChangeDraft,
  type SettleDraft,
} from "@/hooks/use-saved-draft"
import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  loadTransferDraft,
  savedTransferDraft,
  saveTransferDraft,
  startTransferFrom,
  type TransferDraft,
} from "../utils/transfer-draft"

export type ChangeTransferDraft = ChangeDraft<TransferDraft>
export type SettleTransferDraft = SettleDraft<TransferDraft>

/**
 * The transfer being prepared, saved on the device with each change (see
 * `utils/transfer-draft.ts`, `hooks/use-saved-draft.ts`); its answer
 * settles it (`useSubmitTransfer`). What was sent stays as it was sent: no
 * change reaches a draft awaiting an answer, nor one she left.
 *
 * A draft with nothing read opens on `currentStoreId` (`startTransferFrom`).
 *
 * @example const { draft, change, settle } = useTransferDraft(user.user_id, store.id)
 */
export function useTransferDraft(
  userId: string,
  currentStoreId: string | null,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const shelf = useMemo(
    () => ({
      read: () => savedTransferDraft(store, userId),
      load: () => loadTransferDraft(store, userId),
      write: (draft: TransferDraft) => saveTransferDraft(store, userId, draft),
    }),
    [store, userId]
  )
  const saved = useSavedDraft(shelf, (started) =>
    startTransferFrom(started, currentStoreId)
  )
  const onScreen = useOnScreen()
  const { change: write } = saved
  const change: ChangeTransferDraft = useCallback(
    (edit) => {
      if (!onScreen.current) return
      write((draft) => (draft.uncertain ? draft : edit(draft)))
    },
    [write, onScreen]
  )
  return { draft: saved.draft, change, settle: saved.settle }
}

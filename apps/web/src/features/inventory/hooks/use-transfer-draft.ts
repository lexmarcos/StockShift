import { useCallback, useEffect, useState } from "react"

import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  clearTransferDraft,
  loadTransferDraft,
  newTransferDraft,
  saveTransferDraft,
  startTransferFrom,
  type TransferDraft,
} from "../utils/transfer-draft"

/**
 * The transfer being prepared, saved on the device after every change (see
 * `utils/transfer-draft.ts`). `finish` drops it once the API made the
 * transfer, so the next one starts clean with a new idempotency key.
 *
 * A draft with nothing read opens on `currentStoreId` (`startTransferFrom`).
 *
 * @example const { draft, change, finish } = useTransferDraft(user.user_id, store.id)
 */
export function useTransferDraft(
  userId: string,
  currentStoreId: string | null,
  storage: KeyValueStorage = deviceStorage()
) {
  const [store] = useState(() => storage)
  const [draft, setDraft] = useState(() =>
    startTransferFrom(loadTransferDraft(store, userId), currentStoreId)
  )
  useEffect(() => {
    saveTransferDraft(store, userId, draft)
  }, [store, userId, draft])
  const change = useCallback(
    (edit: (current: TransferDraft) => TransferDraft) => setDraft(edit),
    []
  )
  const finish = useCallback(() => {
    clearTransferDraft(store, userId)
    setDraft(newTransferDraft())
  }, [store, userId])
  return { draft, change, finish }
}

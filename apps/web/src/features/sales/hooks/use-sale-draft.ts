import { useCallback, useEffect, useState } from "react"

import { deviceStorage, type KeyValueStorage } from "@/lib/device-storage"

import {
  clearSaleDraft,
  loadSaleDraft,
  newSaleDraft,
  saveSaleDraft,
  startSaleIn,
  type SaleDraft,
} from "../utils/sale-draft"

export type ChangeSaleDraft = (edit: (draft: SaleDraft) => SaleDraft) => void

/**
 * The sale being made, saved on the device after every change (see
 * `utils/sale-draft.ts`). `finish` drops it once the API made the sale, so
 * the next one starts clean with a new idempotency key. A draft with
 * nothing read opens on `currentStoreId` (`startSaleIn`).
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
  useEffect(() => {
    saveSaleDraft(store, userId, draft)
  }, [store, userId, draft])
  const change: ChangeSaleDraft = useCallback((edit) => setDraft(edit), [])
  const finish = useCallback(() => {
    clearSaleDraft(store, userId)
    setDraft(startSaleIn(newSaleDraft(), currentStoreId))
  }, [store, userId, currentStoreId])
  return { draft, change, finish }
}

import { useState } from "react"

import type { Store } from "@/types/api"

import { deviceStorage, type KeyValueStorage } from "../utils/saved-json"
import {
  readStoreChoice,
  resolveStoreChoice,
  saveStoreChoice,
  type StoreChoice,
} from "../utils/store-choice"

/**
 * The store the stock screens are about, remembered on this device per
 * person ("Todas as lojas" too). Null while the stores load or when there's
 * none in use.
 *
 * @example const [choice, choose] = useStoreChoice(user.user_id, stores.data)
 */
export function useStoreChoice(
  userId: string,
  stores: readonly Store[] | undefined,
  storage: KeyValueStorage = deviceStorage()
): [StoreChoice | null, (choice: StoreChoice) => void] {
  const [saved, setSaved] = useState(() => readStoreChoice(storage, userId))
  const choose = (choice: StoreChoice) => {
    saveStoreChoice(storage, userId, choice)
    setSaved(choice)
  }
  return [stores ? resolveStoreChoice(saved, stores) : null, choose]
}

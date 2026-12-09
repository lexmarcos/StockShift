import { useQueryClient } from "@tanstack/react-query"

import { useShowToast } from "@/lib/toasts"
import type { Store } from "@/types/api"

import {
  setStoreArchived,
  useSetStoreArchived,
} from "../api/set-store-archived"
import { invalidateInventory } from "../api/use-inventory-mutation"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"

/**
 * Archive/reactivate a store without asking (it's reversible): the toast
 * offers "Desfazer". Archiving a store with units in stock is refused by
 * the API (409), said in a toast.
 *
 * @example const { toggle, pendingId } = useToggleStoreArchived(); toggle(store)
 */
export function useToggleStoreArchived() {
  const queryClient = useQueryClient()
  const notify = useShowToast()
  const mutation = useSetStoreArchived()
  const undo = async (store: Store, archived: boolean) => {
    try {
      await setStoreArchived({ storeId: store.id, archived: !archived })
      notify({
        tone: "success",
        title: archived
          ? `Loja ${store.name} reativada`
          : `Loja ${store.name} arquivada`,
      })
    } catch (error) {
      notify({ tone: "error", title: inventoryErrorMessage(error) })
    }
    await invalidateInventory(queryClient)
  }
  const toggle = (store: Store) => {
    const archived = !store.archived
    mutation.mutate(
      { storeId: store.id, archived },
      {
        onSuccess: () =>
          notify({
            tone: "success",
            title: archived
              ? `Loja ${store.name} arquivada`
              : `Loja ${store.name} reativada`,
            action: {
              label: "Desfazer",
              onAction: () => void undo(store, archived),
            },
          }),
        onError: (error) =>
          notify({ tone: "error", title: inventoryErrorMessage(error) }),
      }
    )
  }
  const pendingId = mutation.isPending ? mutation.variables.storeId : null
  return { toggle, pendingId }
}

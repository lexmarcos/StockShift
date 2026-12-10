import { useState } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { outcomeUnknown } from "@/lib/api-error-message"
import { useShowToast } from "@/lib/toasts"
import { randomUuid } from "@/utils/random-uuid"

import { useCreateCount } from "../api/create-count"
import { getCounts } from "../api/get-counts"
import { openCountId } from "../utils/describe-inventory-error"

/**
 * "Contar estoque" for a store: one open count per store, so an open one
 * is opened instead (looked up first; a 409 naming it, when someone else
 * just started it, leads there too). A new count's key is kept across an
 * unknown outcome, so the retry is the same count.
 *
 * @example const counting = useStartCount(); counting.start("store-natal")
 */
export function useStartCount() {
  const navigate = useNavigate()
  const notify = useShowToast()
  const [key, setKey] = useState(randomUuid)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const create = useCreateCount()
  const open = (countId: string) =>
    void navigate(paths.stock.count.getHref(countId))
  /** The count to open: the store's open one, or a new one. */
  const begin = async (storeId: string): Promise<string> => {
    const page = await getCounts({ storeId, status: "open" }, null)
    const [existing] = page.items
    if (existing) return existing.id
    const count = await create.mutateAsync({
      store_id: storeId,
      idempotency_key: key,
    })
    setKey(randomUuid())
    notify({ tone: "success", title: `Contagem aberta: ${count.store.name}` })
    return count.id
  }
  const start = async (storeId: string): Promise<void> => {
    setPending(true)
    setError(null)
    try {
      open(await begin(storeId))
    } catch (failure) {
      const already = openCountId(failure)
      if (already) open(already)
      else {
        if (!outcomeUnknown(failure)) setKey(randomUuid())
        setError(failure)
      }
    } finally {
      setPending(false)
    }
  }
  return { start: (storeId: string) => void start(storeId), pending, error }
}

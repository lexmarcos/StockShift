import { useSearchParams } from "react-router"

import { useCurrentStore } from "@/lib/current-store"

const ALL_PARAM = "lojas"
const ALL_VALUE = "todas"

/**
 * The store a list shows: the current store, or every store she reaches
 * when she asked for "Todas as lojas" (in the URL, `?lojas=todas`, so a
 * trip to a variant and back keeps it; only with two or more stores).
 * `storeId` null = every store. Switching the store itself is the shell's
 * job (`StoreSwitcher`).
 *
 * @example const scope = useStoreScope(); useCounts({ storeId: scope.storeId })
 */
export function useStoreScope() {
  const { store, stores } = useCurrentStore()
  const [params, setParams] = useSearchParams()
  const all = stores.length > 1 && params.get(ALL_PARAM) === ALL_VALUE
  const showAll = (next: boolean) =>
    setParams(
      (current) => {
        const query = new URLSearchParams(current)
        if (next) query.set(ALL_PARAM, ALL_VALUE)
        else query.delete(ALL_PARAM)
        return query
      },
      { replace: true }
    )
  return { storeId: all ? null : (store?.id ?? null), all, showAll }
}

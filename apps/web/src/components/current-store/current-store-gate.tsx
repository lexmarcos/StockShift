import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"

import {
  FullScreenError,
  FullScreenLoading,
  FullScreenOffline,
} from "@/components/feedback/full-screen-status"
import { apiErrorMessage } from "@/lib/api-error-message"
import {
  CurrentStoreProvider,
  useCurrentStoreState,
  type CurrentStore,
} from "@/lib/current-store"
import { activeStores, getStoresQueryOptions } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

import { StoreChooserScreen } from "./store-chooser-screen"

/**
 * Renders the signed-in app only once her current store is known: the
 * stores load (the guard's spinner, so nothing jumps), and with two or
 * more and none remembered she picks one on a full screen first. The URL
 * stays the page she asked for, which opens right after. A failed refetch
 * later keeps the stores she had: only a first load that fails blocks.
 *
 * @example <CurrentStoreGate userId={user.user_id}>{shell}</CurrentStoreGate>
 */
export function CurrentStoreGate({
  userId,
  children,
}: {
  userId: string
  children: ReactNode
}) {
  const stores = useQuery(getStoresQueryOptions())
  if (stores.data === undefined) {
    if (stores.isError)
      return (
        <FullScreenError
          message={apiErrorMessage(stores.error)}
          onRetry={() => void stores.refetch()}
        />
      )
    if (stores.fetchStatus === "paused") return <FullScreenOffline />
    return <FullScreenLoading />
  }
  return (
    <ChosenStore userId={userId} stores={stores.data}>
      {children}
    </ChosenStore>
  )
}

function ChosenStore({
  userId,
  stores,
  children,
}: {
  userId: string
  stores: readonly Store[]
  children: ReactNode
}) {
  const { state, choose } = useCurrentStoreState(userId, stores)
  const active = activeStores(stores)
  if (state.kind === "choose")
    return <StoreChooserScreen stores={active} onChoose={choose} />
  const current: CurrentStore = {
    store: state.kind === "chosen" ? state.store : null,
    stores: active,
    setStore: (storeId) => {
      if (active.some((store) => store.id === storeId)) choose(storeId)
    },
  }
  return <CurrentStoreProvider value={current}>{children}</CurrentStoreProvider>
}

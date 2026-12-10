import type { ReactNode } from "react"
import { Link } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { CountStatus, CountSummary, Store } from "@/types/api"

import { useCounts } from "../api/get-counts"
import { activeStores, useStores } from "../api/get-stores"
import { useStartCount } from "../hooks/use-start-count"
import { useStoreChoice } from "../hooks/use-store-choice"
import { formatMoment } from "../utils/dates"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { readCount } from "../utils/move-words"
import { ALL_STORES } from "../utils/store-choice"
import { LoadMoreButton } from "./load-more-button"
import { NoStores } from "./no-stores"
import { ROW_LINK_CLASS } from "./row-link"
import { StartCountOverlay } from "./start-count-overlay"
import { StorePicker } from "./store-picker"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

function CountRow({ count }: { count: CountSummary }) {
  const when =
    count.closed_at && count.closed_by
      ? `Encerrada em ${formatMoment(count.closed_at)} · ${count.closed_by.display_name}`
      : `Começou em ${formatMoment(count.created_at)} · ${count.created_by.display_name}`
  return (
    <li className="border-b last:border-b-0">
      <Link to={paths.stock.count.getHref(count.id)} className={ROW_LINK_CLASS}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">{count.store.name}</span>
          <span className="truncate text-sm text-muted-foreground tabular-nums">
            {when}
          </span>
        </span>
        <span className="shrink-0 text-base tabular-nums">
          {readCount(count.scanned_count)}
        </span>
      </Link>
    </li>
  )
}

const SECTIONS: Record<CountStatus, { title: string; empty: string }> = {
  open: { title: "Em andamento", empty: "Nenhuma contagem em andamento." },
  closed: { title: "Encerradas", empty: "Nenhuma contagem encerrada ainda." },
}

function CountSection(props: { storeId: string | null; status: CountStatus }) {
  const counts = useCounts({ storeId: props.storeId, status: props.status })
  const { title, empty } = SECTIONS[props.status]
  const headingId = `counts-${props.status}`
  const items = counts.data?.pages.flatMap((page) => page.items) ?? []
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-medium">
        {title}
      </h2>
      {counts.isPending ? (
        <ListSkeleton label={`Carregando ${title.toLowerCase()}`} />
      ) : counts.isError ? (
        <ListFailure
          error={counts.error}
          onRetry={() => void counts.refetch()}
          describe={inventoryErrorMessage}
        />
      ) : items.length === 0 ? (
        <p className="text-base text-muted-foreground">{empty}</p>
      ) : (
        <ul
          aria-label={title}
          className="flex flex-col overflow-hidden rounded-2xl border"
        >
          {items.map((count) => (
            <CountRow key={count.id} count={count} />
          ))}
        </ul>
      )}
      {counts.hasNextPage && (
        <LoadMoreButton
          loading={counts.isFetchingNextPage}
          onLoad={() => void counts.fetchNextPage()}
        />
      )}
    </section>
  )
}

/** "Contar estoque": straight in with one store; with more, which one first. */
function useCountAction(stores: readonly Store[], choice: string | null) {
  const counting = useStartCount()
  const { task, key, start, overlay } = useOverlayTask<"start">()
  const active = activeStores(stores)
  const [only] = active
  const action = (
    <PendingButton
      pending={counting.pending && task === null}
      label="Contar estoque"
      pendingLabel="Abrindo contagem"
      onClick={() =>
        only && active.length === 1 ? counting.start(only.id) : start("start")
      }
    />
  )
  const panel = task === "start" && (
    <StartCountOverlay
      key={key}
      {...overlay}
      stores={stores}
      initial={choice === ALL_STORES ? null : choice}
      counting={counting}
    />
  )
  const failure = task === null && counting.error !== null && (
    <ErrorAlert message={inventoryErrorMessage(counting.error)} />
  )
  return { action, panel, failure }
}

function CountsContent(props: {
  stores: readonly Store[]
  choice: string
  choose: (choice: string) => void
  frame: (content: ReactNode, action?: ReactNode) => ReactNode
}) {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.stockManage)
  const { action, panel, failure } = useCountAction(props.stores, props.choice)
  const storeId = props.choice === ALL_STORES ? null : props.choice
  return props.frame(
    <>
      {failure}
      <StorePicker
        stores={props.stores}
        value={props.choice}
        onChange={props.choose}
        allowAll
      />
      <CountSection storeId={storeId} status="open" />
      <CountSection storeId={storeId} status="closed" />
      {panel}
    </>,
    canManage && action
  )
}

function countsFrame(content: ReactNode, action?: ReactNode) {
  return (
    <Page title="Contagens" back={BACK} primaryAction={action}>
      {content}
    </Page>
  )
}

/**
 * "Contagens": counts in progress first, then closed ones, in the stores
 * she reaches. "Contar estoque" (`stock.manage`) opens the store's count —
 * the one already open there, if any (one per store).
 *
 * @example <CountsScreen />
 */
export function CountsScreen() {
  const user = useUser()
  const stores = useStores()
  const [choice, choose] = useStoreChoice(user.user_id, stores.data)
  if (stores.isPending)
    return countsFrame(<ListSkeleton label="Carregando lojas" />)
  if (stores.isError)
    return countsFrame(
      <ListFailure error={stores.error} onRetry={() => void stores.refetch()} />
    )
  if (activeStores(stores.data).length === 0 || choice === null)
    return countsFrame(<NoStores />)
  return (
    <CountsContent
      stores={stores.data}
      choice={choice}
      choose={choose}
      frame={countsFrame}
    />
  )
}

import type { ReactNode } from "react"
import { Link } from "react-router"

import { StoreScope } from "@/components/current-store/store-scope"
import { useStoreScope } from "@/components/current-store/use-store-scope"
import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import type { CountStatus, CountSummary } from "@/types/api"
import { formatMoment } from "@/utils/dates"

import { useCounts } from "../api/get-counts"
import { useStartCount } from "../hooks/use-start-count"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { readCount } from "../utils/move-words"
import { NoStores } from "./no-stores"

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

function countsFrame(content: ReactNode, action?: ReactNode) {
  return (
    <Page title="Contagens" back={BACK} primaryAction={action}>
      {content}
    </Page>
  )
}

/**
 * "Contagens": counts in progress first, then closed ones, in the current
 * store (or "Todas as lojas"). "Contar estoque" (`stock.manage`) opens the
 * current store's count straight away — the one already open there, if
 * any (one per store). Counting another store = switching to it first.
 *
 * @example <CountsScreen />
 */
export function CountsScreen() {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.stockManage)
  const { store } = useCurrentStore()
  const scope = useStoreScope()
  const counting = useStartCount()
  if (store === null) return countsFrame(<NoStores />)
  const action = (
    <PendingButton
      pending={counting.pending}
      label="Contar estoque"
      pendingLabel="Abrindo contagem"
      onClick={() => counting.start(store.id)}
    />
  )
  return countsFrame(
    <>
      {counting.error !== null && (
        <ErrorAlert message={inventoryErrorMessage(counting.error)} />
      )}
      <StoreScope all={scope.all} onShowAll={scope.showAll} />
      <CountSection storeId={scope.storeId} status="open" />
      <CountSection storeId={scope.storeId} status="closed" />
    </>,
    canManage && action
  )
}

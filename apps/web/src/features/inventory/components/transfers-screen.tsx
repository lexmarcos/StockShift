import type { ReactNode } from "react"
import { Link } from "react-router"

import { StoreScope } from "@/components/current-store/store-scope"
import { useStoreScope } from "@/components/current-store/use-store-scope"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import type { TransferStatus, TransferSummary } from "@/types/api"
import { formatMoment } from "@/utils/dates"

import { useTransfers } from "../api/get-transfers"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { transferProgress, transferStatusWords } from "../utils/move-words"
import { NoStores } from "./no-stores"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

function TransferRow({ transfer }: { transfer: TransferSummary }) {
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.stock.transfer.getHref(transfer.id)}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">
            {transfer.from_store.name} → {transfer.to_store.name}
          </span>
          <span className="truncate text-sm text-muted-foreground tabular-nums">
            {formatMoment(transfer.created_at)} ·{" "}
            {transfer.created_by.display_name}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base">
            {transferStatusWords(transfer.status)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {transferProgress(transfer.units)}
          </span>
        </span>
      </Link>
    </li>
  )
}

const SECTIONS: Record<TransferStatus, { title: string; empty: string }> = {
  in_transit: {
    title: "A caminho",
    empty: "Nenhuma transferência a caminho.",
  },
  completed: { title: "Concluídas", empty: "Nenhuma transferência concluída." },
}

function TransferSection(props: {
  storeId: string | null
  status: TransferStatus
}) {
  const transfers = useTransfers({
    storeId: props.storeId,
    status: props.status,
  })
  const { title, empty } = SECTIONS[props.status]
  const headingId = `transfers-${props.status}`
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-medium">
        {title}
      </h2>
      {transfers.isPending ? (
        <ListSkeleton label={`Carregando ${title.toLowerCase()}`} />
      ) : transfers.isError ? (
        <ListFailure
          error={transfers.error}
          onRetry={() => void transfers.refetch()}
          describe={inventoryErrorMessage}
        />
      ) : (
        <TransferItems
          items={transfers.data.pages.flatMap((page) => page.items)}
          label={title}
          empty={empty}
        />
      )}
      {transfers.hasNextPage && (
        <LoadMoreButton
          loading={transfers.isFetchingNextPage}
          onLoad={() => void transfers.fetchNextPage()}
        />
      )}
    </section>
  )
}

function TransferItems(props: {
  items: readonly TransferSummary[]
  label: string
  empty: string
}) {
  if (props.items.length === 0)
    return <p className="text-base text-muted-foreground">{props.empty}</p>
  return (
    <ul
      aria-label={props.label}
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {props.items.map((transfer) => (
        <TransferRow key={transfer.id} transfer={transfer} />
      ))}
    </ul>
  )
}

function NewTransferLink() {
  return (
    <Link
      to={paths.stock.newTransfer.getHref()}
      className={buttonVariants({ size: "lg" })}
    >
      Nova transferência
    </Link>
  )
}

/**
 * "Transferências": what's on its way first, then what's done, from or to
 * the current store (or "Todas as lojas", every store she reaches). Each opens its page; "Nova transferência" with
 * `stock.manage`.
 *
 * @example <TransfersScreen />
 */
export function TransfersScreen() {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.stockManage)
  const { store } = useCurrentStore()
  const scope = useStoreScope()
  const page = (content: ReactNode) => (
    <Page
      title="Transferências"
      back={BACK}
      primaryAction={canManage && <NewTransferLink />}
    >
      {content}
    </Page>
  )
  if (store === null) return page(<NoStores />)
  return page(
    <>
      <StoreScope all={scope.all} onShowAll={scope.showAll} />
      <TransferSection storeId={scope.storeId} status="in_transit" />
      <TransferSection storeId={scope.storeId} status="completed" />
    </>
  )
}

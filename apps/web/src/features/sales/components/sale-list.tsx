import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { paths } from "@/config/paths"
import type { SaleSummary } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useSales, type SaleFilters } from "../api/get-sales"
import { happenedWhen } from "../utils/business-day"
import { salesErrorMessage } from "../utils/describe-sales-error"

function SaleRow(props: { sale: SaleSummary; showStore: boolean }) {
  const { sale } = props
  const cancelled = sale.status === "cancelled"
  const who = [
    sale.customer?.name ?? "Sem cliente",
    props.showStore && sale.store.name,
    sale.seller.display_name,
  ].filter(Boolean)
  return (
    <li className="border-b last:border-b-0">
      <Link to={paths.sales.sale.getHref(sale.id)} className={ROW_LINK_CLASS}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium tabular-nums">
            {happenedWhen(sale.sold_on, sale.sold_at)}
          </span>
          <span className="truncate text-sm text-muted-foreground">
            {who.join(" · ")}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span
            className={
              cancelled
                ? "text-base tabular-nums line-through"
                : "text-base font-medium tabular-nums"
            }
          >
            {formatBrl(sale.total_cents)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {cancelled ? "Cancelada" : unitCount(sale.unit_count)}
          </span>
        </span>
      </Link>
    </li>
  )
}

/**
 * Sales matching `filters`, the latest day first (a sale typed in later is
 * among those of its day), 30 at a time ("Carregar mais"): when, who bought and who sold, the total and the units (or "Cancelada",
 * in words).
 *
 * @example <SaleList filters={{ storeId }} label="Vendas" empty="Nenhuma venda ainda." showStore={false} />
 */
export function SaleList(props: {
  filters: SaleFilters
  label: string
  empty: string
  /** "Todas as lojas": say which store each sale was made in. */
  showStore: boolean
}) {
  const sales = useSales(props.filters)
  if (sales.isPending)
    return <ListSkeleton label={`Carregando ${props.label.toLowerCase()}`} />
  if (sales.isError)
    return (
      <ListFailure
        error={sales.error}
        onRetry={() => void sales.refetch()}
        describe={salesErrorMessage}
      />
    )
  const items = sales.data.pages.flatMap((page) => page.items)
  if (items.length === 0)
    return <p className="text-base text-muted-foreground">{props.empty}</p>
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label={props.label}
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {items.map((sale) => (
          <SaleRow key={sale.id} sale={sale} showStore={props.showStore} />
        ))}
      </ul>
      {sales.hasNextPage && (
        <LoadMoreButton
          loading={sales.isFetchingNextPage}
          onLoad={() => void sales.fetchNextPage()}
        />
      )}
    </div>
  )
}

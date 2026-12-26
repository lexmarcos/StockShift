import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { OverviewItem, Store } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

import { useStockOverview, type StockFilters } from "../api/get-stock-overview"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { ExpiryNote } from "./expiry-note"

/**
 * "Natal 8 · Janduís 4 (+2 a caminho)", in the stores' order: a store with
 * only units on their way still shows (they aren't in its stock yet).
 */
function perStore(item: OverviewItem, stores: readonly Store[]): string {
  return stores
    .map((store) => {
      const count = item.stores.find((s) => s.store_id === store.id)
      if (!count || (count.in_stock === 0 && count.in_transit === 0))
        return null
      const coming = count.in_transit ? ` (+${count.in_transit} a caminho)` : ""
      return `${store.name} ${count.in_stock}${coming}`
    })
    .filter(Boolean)
    .join(" · ")
}

function StockRow(props: {
  item: OverviewItem
  stores: readonly Store[]
  showStores: boolean
  today: string
}) {
  const { item } = props
  const state = useComingFrom("Estoque")
  const split = props.showStores ? perStore(item, props.stores) : ""
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.stock.variant.getHref(item.variant.id)}
        state={state}
        className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-base font-medium">
            {variantTitle(item.variant)}
          </span>
          {item.variant.product.brand && (
            <span className="truncate text-sm text-muted-foreground">
              {item.variant.product.brand.name}
            </span>
          )}
          <ExpiryNote expiresOn={item.next_expiry} today={props.today} />
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base tabular-nums">{item.in_stock} un.</span>
          {item.in_transit > 0 && !split && (
            <span className="text-sm text-muted-foreground tabular-nums">
              +{item.in_transit} a caminho
            </span>
          )}
          {split && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {split}
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}

function Empty(props: {
  filtered: boolean
  expiring: boolean
  onClear: () => void
}) {
  if (!props.filtered)
    return (
      <div className="flex flex-col items-start gap-2 rounded-2xl border border-dashed px-4 py-6">
        <p className="text-lg font-medium">Nenhum produto em estoque</p>
        <p className="text-base text-muted-foreground">
          O que chegar por “Dar entrada” aparece aqui, com a validade de cada
          lote.
        </p>
      </div>
    )
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-dashed px-4 py-6">
      <p className="text-lg font-medium">
        {props.expiring
          ? "Nada vence nos próximos 60 dias"
          : "Nenhum produto encontrado"}
      </p>
      <Button variant="outline" size="lg" onClick={props.onClear}>
        Limpar busca e filtro
      </Button>
    </div>
  )
}

/**
 * Variants with stock, 30 at a time ("Carregar mais", like the catalog):
 * total per row and, across all stores, the split per store; the nearest
 * expiry in words.
 *
 * @example <StockList filters={filters} stores={stores} onClear={clear} />
 */
export function StockList(props: {
  filters: StockFilters
  stores: readonly Store[]
  onClear: () => void
}) {
  const stock = useStockOverview(props.filters)
  const today = companyToday()
  if (stock.isPending) return <ListSkeleton label="Carregando estoque" />
  if (stock.isError)
    return (
      <ListFailure
        error={stock.error}
        onRetry={() => void stock.refetch()}
        describe={inventoryErrorMessage}
      />
    )
  const items = stock.data.pages.flatMap((page) => page.items)
  const expiring = props.filters.expiringWithinDays !== null
  const filtered = expiring || props.filters.search.trim() !== ""
  if (items.length === 0)
    return (
      <Empty filtered={filtered} expiring={expiring} onClear={props.onClear} />
    )
  return (
    <div className="flex flex-col items-stretch gap-4">
      <ul
        aria-label="Estoque"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {items.map((item) => (
          <StockRow
            key={item.variant.id}
            item={item}
            stores={props.stores}
            showStores={props.filters.storeId === null}
            today={today}
          />
        ))}
      </ul>
      {stock.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          disabled={stock.isFetchingNextPage}
          aria-busy={stock.isFetchingNextPage}
          onClick={() => void stock.fetchNextPage()}
        >
          {stock.isFetchingNextPage && <Spinner data-icon="inline-start" />}
          {stock.isFetchingNextPage ? "Carregando" : "Carregar mais"}
        </Button>
      )}
    </div>
  )
}

import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import type { EntrySummary } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { unitCount } from "@/utils/variant-words"

import { useEntries } from "../api/get-entries"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { entryKindText } from "../utils/stock-words"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

function itemCount(count: number): string {
  return count === 1 ? "1 produto" : `${count} produtos`
}

function EntryRow({ entry }: { entry: EntrySummary }) {
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.stock.entry.getHref(entry.id)}
        className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium tabular-nums">
            {formatMoment(entry.created_at)}
          </span>
          <span className="truncate text-sm text-muted-foreground">
            {entry.store.name} · {entry.created_by.display_name}
          </span>
          {entry.kind === "opening" && (
            <span className="text-sm text-muted-foreground">
              {entryKindText(entry.kind)}
            </span>
          )}
          {entry.note && (
            <span className="line-clamp-1 text-sm text-muted-foreground">
              {entry.note}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base tabular-nums">
            {unitCount(entry.unit_count)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {itemCount(entry.item_count)}
          </span>
        </span>
      </Link>
    </li>
  )
}

function Empty() {
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-dashed px-4 py-6">
      <p className="text-lg font-medium">Nenhuma entrada ainda</p>
      <p className="text-base text-muted-foreground">
        Cada pedido recebido por “Dar entrada” fica aqui, com as etiquetas para
        imprimir de novo.
      </p>
      <Link
        to={paths.stock.newEntry.getHref()}
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Dar entrada
      </Link>
    </div>
  )
}

function EntryList() {
  const entries = useEntries()
  if (entries.isPending) return <ListSkeleton label="Carregando entradas" />
  if (entries.isError)
    return (
      <ListFailure
        error={entries.error}
        onRetry={() => void entries.refetch()}
        describe={inventoryErrorMessage}
      />
    )
  const items = entries.data.pages.flatMap((page) => page.items)
  if (items.length === 0) return <Empty />
  return (
    <div className="flex flex-col items-stretch gap-4">
      <ul
        aria-label="Entradas"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {items.map((entry) => (
          <EntryRow key={entry.id} entry={entry} />
        ))}
      </ul>
      {entries.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          disabled={entries.isFetchingNextPage}
          aria-busy={entries.isFetchingNextPage}
          onClick={() => void entries.fetchNextPage()}
        >
          {entries.isFetchingNextPage && <Spinner data-icon="inline-start" />}
          {entries.isFetchingNextPage ? "Carregando" : "Carregar mais"}
        </Button>
      )}
    </div>
  )
}

/**
 * "Entradas": the orders received (and stock already owned, said so), newest first, in the stores she
 * reaches. Each opens its page, where the labels print again (a jammed
 * printer, a lost sheet).
 *
 * @example <EntriesScreen />
 */
export function EntriesScreen() {
  return (
    <Page title="Entradas" back={BACK}>
      <EntryList />
    </Page>
  )
}

import {
  ArrowRight01Icon,
  Clock01Icon,
  Invoice01Icon,
  ShoppingBasket01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { useReloadUserWhenForbidden } from "@/components/feedback/list-states"
import {
  NavigationList,
  type NavigationItem,
} from "@/components/navigation-list/navigation-list"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { MonthReport, Store } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useExpiring } from "../api/get-expiring"
import { useFiadoReport } from "../api/get-fiado-report"
import { useMonthReport } from "../api/get-month-report"
import { useRunningLow } from "../api/get-running-low"
import { reportErrorMessage } from "../utils/describe-report-error"
import { loadedPages } from "../utils/loaded-pages"
import { monthName } from "../utils/report-month"
import {
  expiringWords,
  lateWords,
  profitWords,
  runningLowWords,
  saleCount,
} from "../utils/report-words"

/** One line of the summary: when, what about it, and how much was sold. */
function SoldLine(props: {
  label: string
  lines: readonly string[]
  sold: string | null
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-base font-medium">{props.label}</span>
        {props.sold && (
          <span className="ml-auto text-xl font-medium tabular-nums">
            {props.sold}
          </span>
        )}
      </span>
      {props.lines.map((line) => (
        <span key={line} className="text-sm text-muted-foreground tabular-nums">
          {line}
        </span>
      ))}
    </span>
  )
}

function monthLines({ current, month }: MonthReport): string[] {
  if (current.sale_count === 0)
    return [`Nenhuma venda em ${monthName(month)} ainda`]
  const lines = [saleCount(current.sale_count)]
  if (current.profit_cents !== null) {
    const { label, amount } = profitWords(current.profit_cents)
    lines.push(`${label}: ${amount}`)
  }
  return lines
}

function SalesSummary({ report }: { report: MonthReport }) {
  const { current, today } = report
  const state = useComingFrom("Início")
  return (
    <ul className="flex flex-col overflow-hidden rounded-2xl border">
      <li className="flex min-h-16 items-center border-b px-4 py-3">
        <SoldLine
          label="Hoje"
          lines={[
            today.sale_count === 0
              ? "Nenhuma venda ainda"
              : saleCount(today.sale_count),
          ]}
          sold={today.sale_count === 0 ? null : formatBrl(today.sold_cents)}
        />
      </li>
      <li>
        <Link
          to={paths.reports.month.getHref()}
          state={state}
          className={ROW_LINK_CLASS}
        >
          <SoldLine
            label="Este mês"
            lines={monthLines(report)}
            sold={
              current.sale_count === 0 ? null : formatBrl(current.sold_cents)
            }
          />
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
        </Link>
      </li>
    </ul>
  )
}

function SummarySkeleton() {
  return (
    <output className="flex flex-col overflow-hidden rounded-2xl border">
      <span className="sr-only">Carregando o resumo</span>
      {[0, 1].map((row) => (
        <div
          key={row}
          className="flex min-h-16 items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0"
        >
          <Skeleton className="h-5 w-20 motion-reduce:animate-none" />
          <Skeleton className="h-6 w-28 motion-reduce:animate-none" />
        </div>
      ))}
    </output>
  )
}

/** What waits for her, each row only when it has something. */
function useAttention(storeId: string) {
  const fiado = useFiadoReport(storeId)
  const expiring = useExpiring(storeId)
  const low = useRunningLow(storeId)
  const state = useComingFrom("Início")
  const [firstFiado] = fiado.data?.pages ?? []
  const [firstExpiry] = expiring.data?.pages ?? []
  const rows: Array<
    Omit<NavigationItem, "description"> & { words?: string | null }
  > = [
    {
      label: "Fiado atrasado",
      words:
        firstFiado &&
        lateWords({
          late_cents: firstFiado.late_cents,
          ...loadedPages(fiado.data?.pages ?? []),
        }),
      icon: Invoice01Icon,
      to: paths.reports.fiado.getHref(),
    },
    {
      label: "Vencendo",
      words: firstExpiry && expiringWords(firstExpiry.groups),
      icon: Clock01Icon,
      to: paths.reports.expiring.getHref(),
    },
    {
      label: "Acabando",
      words: low.data && runningLowWords(loadedPages(low.data.pages)),
      icon: ShoppingBasket01Icon,
      to: paths.reports.runningLow.getHref(),
    },
  ]
  const items = rows.flatMap(({ words, ...row }): NavigationItem[] =>
    words ? [{ ...row, description: words, attention: true, state }] : []
  )
  return { items, queries: [fiado, expiring, low] }
}

/** In place of what didn't load; the rest of the page goes on. */
function SummaryFailure(props: { error: unknown; onRetry: () => void }) {
  const forbidden = useReloadUserWhenForbidden(props.error)
  if (forbidden) return null
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="alert" className="text-base">
        O resumo não carregou por inteiro. {reportErrorMessage(props.error)}
      </p>
      <Button variant="outline" onClick={props.onRetry}>
        Tentar de novo
      </Button>
    </div>
  )
}

/**
 * The summary on "Início", of the store she is working in: today and this
 * month, then late fiado, what is expiring and what is running low, only
 * when there is some. Each opens its report. It loads on its own: the page
 * and its buttons never wait for it.
 *
 * @example {hasPermission(user, PERMISSIONS.reportsView) && store && <HomeSummary store={store} />}
 */
export function HomeSummary({ store }: { store: Store }) {
  const month = useMonthReport({ month: null, storeId: store.id })
  const attention = useAttention(store.id)
  const state = useComingFrom("Início")
  const failed = [month, ...attention.queries].filter((query) => query.isError)
  return (
    <>
      {(month.data || month.isPending) && (
        <section aria-labelledby="home-sales" className="flex flex-col gap-2">
          <h2
            id="home-sales"
            className="text-sm font-medium text-muted-foreground"
          >
            Vendido em {store.name}
          </h2>
          {month.data ? (
            <SalesSummary report={month.data} />
          ) : (
            <SummarySkeleton />
          )}
        </section>
      )}
      {attention.items.length > 0 && (
        <NavigationList label="Precisa de atenção" items={attention.items} />
      )}
      {failed[0] && (
        <SummaryFailure
          error={failed[0].error}
          onRetry={() => {
            for (const query of failed) void query.refetch()
          }}
        />
      )}
      <Link
        to={paths.reports.index.getHref()}
        state={state}
        className={buttonVariants({
          variant: "outline",
          size: "lg",
          className: "self-start",
        })}
      >
        Ver relatórios
      </Link>
    </>
  )
}

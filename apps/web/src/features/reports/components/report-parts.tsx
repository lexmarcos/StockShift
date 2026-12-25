import type { ReactNode } from "react"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"

import { reportErrorMessage } from "../utils/describe-report-error"

// The pieces every report is made of: its loading and failure, a titled
// block, a large figure, a list of small ones, a ranking's bar, and what
// stands in for figures while there are none.

type Loadable<T> = {
  data: T | undefined
  error: unknown
  isPending: boolean
  isError: boolean
  refetch: () => Promise<unknown>
}

/**
 * A report's figures once they are here: a placeholder while they load, a
 * retry when they didn't.
 *
 * @example <ReportResult query={useStockValue(storeId)} label="Carregando o valor do estoque">{(value) => …}</ReportResult>
 */
export function ReportResult<T>(props: {
  query: Loadable<T>
  label: string
  children: (data: T) => ReactNode
}) {
  const { query } = props
  if (query.isError)
    return (
      <ListFailure
        error={query.error}
        onRetry={() => void query.refetch()}
        describe={reportErrorMessage}
      />
    )
  if (query.data === undefined) return <ListSkeleton label={props.label} />
  return props.children(query.data)
}

/**
 * A titled block of a report; `aside` sits under the title in small text.
 *
 * @example <ReportSection id="received" title="Recebido">…</ReportSection>
 */
export function ReportSection(props: {
  id: string
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  const headingId = `report-${props.id}`
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={headingId} className="text-lg font-medium">
          {props.title}
        </h2>
        {props.aside && (
          <p className="text-sm text-muted-foreground tabular-nums">
            {props.aside}
          </p>
        )}
      </div>
      {props.children}
    </section>
  )
}

/**
 * The figure a page answers with: its name, the amount, and a line about it.
 *
 * @example <dl><BigFigure label="Vendido" value="R$ 1.234,50" note="12 vendas" /></dl>
 */
export function BigFigure(props: {
  label: string
  value: string
  note?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-base text-muted-foreground">{props.label}</dt>
      <dd className="text-3xl font-medium tracking-tight tabular-nums">
        {props.value}
      </dd>
      {props.note && (
        <dd className="text-base text-muted-foreground">{props.note}</dd>
      )}
    </div>
  )
}

/** The bordered list of `FigureRow`s. */
export function FigureList({ children }: { children: ReactNode }) {
  return (
    <dl className="flex flex-col overflow-hidden rounded-2xl border">
      {children}
    </dl>
  )
}

/**
 * One small figure: name on the left, amount on the right (under the name
 * when both don't fit a narrow phone), a line below when it needs one.
 *
 * @example <FigureRow label="Do fiado" value="R$ 50,00" />
 */
export function FigureRow(props: {
  label: string
  value: string
  note?: ReactNode
  strong?: boolean
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b px-4 py-3 last:border-b-0">
      <dt className={props.strong ? "text-base font-medium" : "text-base"}>
        {props.label}
      </dt>
      <dd
        className={
          props.strong
            ? "ml-auto text-base font-medium tabular-nums"
            : "ml-auto text-base tabular-nums"
        }
      >
        {props.value}
      </dd>
      {props.note && (
        <dd className="basis-full text-sm text-muted-foreground tabular-nums">
          {props.note}
        </dd>
      )}
    </div>
  )
}

/** The list of a ranking or of what needs attention. */
export function ReportRows(props: { label: string; children: ReactNode }) {
  return (
    <ul
      aria-label={props.label}
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {props.children}
    </ul>
  )
}

/**
 * How long a row's bar is next to the longest one: 0 to 100. A value below
 * zero (a loss) has no bar; the row's words say it.
 *
 * @example barPercent(50, 200) // 25
 */
export function barPercent(value: number, longest: number): number {
  if (longest <= 0 || value <= 0) return 0
  return Math.min(100, Math.round((value * 100) / longest))
}

/**
 * The bar of a ranking's row. Only for the eyes: the row has the number.
 *
 * @example <RankBar value={5000} longest={20000} />
 */
export function RankBar(props: { value: number; longest: number }) {
  return (
    <span aria-hidden className="block h-1.5 rounded-full bg-muted">
      <span
        className="block h-full rounded-full bg-link"
        style={{ width: `${barPercent(props.value, props.longest)}%` }}
      />
    </span>
  )
}

/** A remark about the figures above it. */
export function ReportNote({ children }: { children: ReactNode }) {
  return <p className="max-w-prose text-sm text-muted-foreground">{children}</p>
}

/**
 * In place of a report with nothing in it yet: what is missing, what will
 * fill it, and the way there when there is one. Never a row of zeros.
 *
 * @example <EmptyReport title="Nada acabando">Aparece aqui o que vendeu…</EmptyReport>
 */
export function EmptyReport(props: {
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed px-4 py-6">
      <p className="text-lg font-medium">{props.title}</p>
      <p className="text-base text-muted-foreground">{props.children}</p>
      {props.action}
    </div>
  )
}

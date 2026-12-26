import { ChartBarLineIcon, PackageRemoveIcon } from "@hugeicons/core-free-icons"

import { NavigationList } from "@/components/navigation-list/navigation-list"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { MonthReport, PaymentMethodView, PeriodFigures } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { useLosses } from "../api/get-losses"
import { useMonthReport } from "../api/get-month-report"
import type { ReportFilters } from "../hooks/use-report-filters"
import { canCompare, firstComparedMonth } from "../utils/month-comparison"
import { monthDays, monthTitle } from "../utils/report-month"
import { profitWords, saleCount, unitsAtCost } from "../utils/report-words"
import { MonthComparison } from "./month-comparison"
import { MonthReceived } from "./month-received"
import { ReportPage } from "./report-page"
import {
  BigFigure,
  EmptyReport,
  ReportNote,
  ReportResult,
} from "./report-parts"

type MethodLabel = (method: PaymentMethodView) => string

function cancelledWords(count: number): string {
  return count === 1
    ? "1 venda cancelada, fora desta conta"
    : `${count} vendas canceladas, fora desta conta`
}

function Sold({ figures }: { figures: PeriodFigures }) {
  const profit =
    figures.profit_cents === null ? null : profitWords(figures.profit_cents)
  const byCard = figures.received.by_card_cents
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-6">
        <BigFigure
          label="Vendido"
          value={formatBrl(figures.sold_cents)}
          note={
            <>
              {saleCount(figures.sale_count)}
              {figures.cancelled_count > 0 && (
                <span className="block">
                  {cancelledWords(figures.cancelled_count)}
                </span>
              )}
            </>
          }
        />
        {profit && <BigFigure label={profit.label} value={profit.amount} />}
      </dl>
      {profit && (
        <ReportNote>
          É o vendido menos o que os produtos custaram.
          {byCard > 0 &&
            " As taxas da maquininha não estão descontadas: confira no extrato dela."}
        </ReportNote>
      )}
    </div>
  )
}

/** Why there is no month before to look at, and when there will be. */
function NoComparisonYet({ firstSaleOn }: { firstSaleOn: string }) {
  return (
    <ReportNote>
      A primeira venda no app foi em {formatDay(firstSaleOn)}. A comparação com
      o mês anterior começa em {monthTitle(firstComparedMonth(firstSaleOn))}.
    </ReportNote>
  )
}

/** Nothing sold, received or given back: not a month of zeros. */
function isQuiet({ sale_count, cancelled_count, received }: PeriodFigures) {
  return (
    sale_count === 0 &&
    cancelled_count === 0 &&
    received.from_sales_cents === 0 &&
    received.from_fiado_cents === 0 &&
    received.refunded_cents === 0
  )
}

function QuietMonth({ report }: { report: MonthReport }) {
  const month = monthTitle(report.month)
  return (
    <EmptyReport title={`Nenhuma venda em ${month}`}>
      {report.finished
        ? "Nada foi vendido nem recebido neste mês."
        : "Quando você finalizar uma venda, o vendido, o recebido e o que mais houver no mês aparecem aqui."}
    </EmptyReport>
  )
}

function MonthFigures(props: {
  report: MonthReport
  methodLabel: MethodLabel
}) {
  const { report } = props
  return (
    <>
      {isQuiet(report.current) ? (
        <QuietMonth report={report} />
      ) : (
        <>
          <Sold figures={report.current} />
          <MonthReceived
            received={report.current.received}
            methodLabel={props.methodLabel}
          />
        </>
      )}
      {canCompare(report) ? (
        <MonthComparison report={report} />
      ) : (
        report.first_sale_on != null && (
          <NoComparisonYet firstSaleOn={report.first_sale_on} />
        )
      )}
    </>
  )
}

/** The month's losses in one line, and the ranking: each opens its report. */
function MoreOfTheMonth({ filters }: { filters: ReportFilters }) {
  const state = useComingFrom("Resumo do mês")
  const losses = useLosses({
    period: monthDays(filters.month),
    storeId: filters.storeId,
  })
  const lost = losses.data?.lost
  return (
    <NavigationList
      label="Deste mês"
      items={[
        {
          label: "Perdas",
          description:
            lost === undefined
              ? "Avariados, vencidos e perdidos"
              : lost.units === 0
                ? "Nenhuma registrada"
                : unitsAtCost(lost),
          icon: PackageRemoveIcon,
          to: paths.reports.losses.getHref(filters.links),
          state,
        },
        {
          label: "Marcas e produtos",
          description: "O que mais vendeu",
          icon: ChartBarLineIcon,
          to: paths.reports.ranking.getHref(filters.links),
          state,
        },
      ]}
    />
  )
}

function MonthContent(props: {
  filters: ReportFilters
  methodLabel: MethodLabel
}) {
  const { filters } = props
  const report = useMonthReport({
    month: filters.chosenMonth,
    storeId: filters.storeId,
  })
  return (
    <>
      <ReportResult query={report} label="Carregando o mês">
        {(data) => (
          <MonthFigures report={data} methodLabel={props.methodLabel} />
        )}
      </ReportResult>
      <MoreOfTheMonth filters={filters} />
    </>
  )
}

/**
 * "Resumo do mês": sold, profit (with `costs.view`), money received, the
 * month before once she has one, and the month's losses.
 *
 * @example <MonthScreen methodLabel={paymentMethodLabel} />
 */
export function MonthScreen({ methodLabel }: { methodLabel: MethodLabel }) {
  return (
    <ReportPage title="Resumo do mês" byMonth>
      {(filters) => (
        <MonthContent filters={filters} methodLabel={methodLabel} />
      )}
    </ReportPage>
  )
}

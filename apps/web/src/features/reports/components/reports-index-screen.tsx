import {
  Calendar03Icon,
  ChartBarLineIcon,
  Clock01Icon,
  Invoice01Icon,
  PackageIcon,
  PackageRemoveIcon,
  ShoppingBasket01Icon,
} from "@hugeicons/core-free-icons"

import { StoreScope } from "@/components/current-store/store-scope"
import { Page } from "@/components/layouts/page"
import { NavigationList } from "@/components/navigation-list/navigation-list"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"
import type { FiadoReport, MonthReport } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useExpiring } from "../api/get-expiring"
import { useFiadoReport } from "../api/get-fiado-report"
import { useMonthReport } from "../api/get-month-report"
import { useRunningLow } from "../api/get-running-low"
import {
  useReportFilters,
  type ReportFilters,
} from "../hooks/use-report-filters"
import { loadedPages } from "../utils/loaded-pages"
import { monthName, monthTitle } from "../utils/report-month"
import { expiringWords, runningLowWords } from "../utils/report-words"
import { ReportNoStore } from "./report-no-store"

const HOME = { to: paths.home.getHref(), label: "Início" }

function monthLine(report: MonthReport | undefined): string {
  if (!report) return "Vendido, recebido e perdas"
  const month = monthName(report.month)
  if (report.current.sale_count === 0)
    return report.finished
      ? `Nenhuma venda em ${month}`
      : `Nenhuma venda em ${month} ainda`
  return `${formatBrl(report.current.sold_cents)} vendidos em ${month}`
}

function fiadoLine(report: FiadoReport | undefined): string {
  if (!report) return "Quem deve, quanto e até quando"
  if (report.balance_cents === 0) return "Ninguém deve"
  const late =
    report.late_cents > 0 ? `, ${formatBrl(report.late_cents)} atrasado` : ""
  return `${formatBrl(report.balance_cents)} a receber${late}`
}

/**
 * Each report's key figure, from the four reads "Início" already made (its
 * cache; a month chosen in a report and brought back here is one more); while one loads, or if it fails, its line says what is there
 * instead. The other three would be a read each just for this list.
 */
function useIndexLines({ storeId, chosenMonth }: ReportFilters) {
  const month = useMonthReport({ month: chosenMonth, storeId })
  const fiado = useFiadoReport(storeId)
  const expiring = useExpiring(storeId)
  const low = useRunningLow(storeId)
  const [expiry] = expiring.data?.pages ?? []
  const shown = chosenMonth && monthTitle(chosenMonth)
  return {
    month: monthLine(month.data),
    ranking: `O que mais vendeu ${shown ? `em ${shown}` : "no mês"}`,
    losses: `Avariados, vencidos, perdidos e brindes ${shown ? `de ${shown}` : "do mês"}`,
    fiado: fiadoLine(fiado.data?.pages[0]),
    expiring: expiry
      ? (expiringWords(expiry.groups) ?? "Nada vence em até 30 dias")
      : "Vencidos e os que vencem em até 90 dias",
    runningLow: low.data
      ? (runningLowWords(loadedPages(low.data.pages)) ?? "Nada acabando")
      : "O que vendeu bem e tem pouco na loja",
  }
}

function ReportsList({ filters }: { filters: ReportFilters }) {
  const lines = useIndexLines(filters)
  // The reports by month open on the month brought back here; the others
  // have none.
  const byMonth = filters.links
  const links = { allStores: filters.scope.all }
  return (
    <>
      <NavigationList
        label="Vendas"
        items={[
          {
            label: "Resumo do mês",
            description: lines.month,
            icon: Calendar03Icon,
            to: paths.reports.month.getHref(byMonth),
          },
          {
            label: "Marcas e produtos",
            description: lines.ranking,
            icon: ChartBarLineIcon,
            to: paths.reports.ranking.getHref(byMonth),
          },
          {
            label: "Fiado",
            description: lines.fiado,
            icon: Invoice01Icon,
            to: paths.reports.fiado.getHref(links),
          },
        ]}
      />
      <NavigationList
        label="Estoque"
        items={[
          {
            label: "Vencendo",
            description: lines.expiring,
            icon: Clock01Icon,
            to: paths.reports.expiring.getHref(links),
          },
          {
            label: "Acabando",
            description: lines.runningLow,
            icon: ShoppingBasket01Icon,
            to: paths.reports.runningLow.getHref(links),
          },
          {
            label: "Valor do estoque",
            description: "Quanto valem os produtos que estão na loja",
            icon: PackageIcon,
            to: paths.reports.stockValue.getHref(links),
          },
          {
            label: "Perdas",
            description: lines.losses,
            icon: PackageRemoveIcon,
            to: paths.reports.losses.getHref(byMonth),
          },
        ]}
      />
    </>
  )
}

/**
 * "Relatórios": one row per question, the ones already at hand with their
 * answer.
 *
 * @example <ReportsIndexScreen />
 */
export function ReportsIndexScreen() {
  const { store } = useCurrentStore()
  const filters = useReportFilters()
  return (
    <Page title="Relatórios" back={HOME}>
      {store === null ? (
        <ReportNoStore />
      ) : (
        <>
          <StoreScope
            all={filters.scope.all}
            onShowAll={filters.scope.showAll}
          />
          <ReportsList filters={filters} />
        </>
      )}
    </Page>
  )
}

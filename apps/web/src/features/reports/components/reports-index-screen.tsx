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
import { monthName } from "../utils/report-month"
import { expiringWords, runningLowWords } from "../utils/report-words"
import { ReportNoStore } from "./report-no-store"

const HOME = { to: paths.home.getHref(), label: "Início" }

function monthLine(report: MonthReport | undefined): string {
  if (!report) return "Vendido, recebido e perdas"
  const month = monthName(report.month)
  return report.current.sale_count === 0
    ? `Nenhuma venda em ${month} ainda`
    : `${formatBrl(report.current.sold_cents)} vendidos em ${month}`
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
 * cache); while one loads, or if it fails, its line says what is there
 * instead. The other three would be a read each just for this list.
 */
function useIndexLines(storeId: string | null) {
  const month = useMonthReport({ month: null, storeId })
  const fiado = useFiadoReport(storeId)
  const expiring = useExpiring(storeId)
  const low = useRunningLow(storeId)
  const [expiry] = expiring.data?.pages ?? []
  return {
    month: monthLine(month.data),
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
  const lines = useIndexLines(filters.storeId)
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
            to: paths.reports.month.getHref(links),
          },
          {
            label: "Marcas e produtos",
            description: "O que mais vendeu no mês",
            icon: ChartBarLineIcon,
            to: paths.reports.ranking.getHref(links),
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
            description: "Avariados, vencidos, perdidos e brindes do mês",
            icon: PackageRemoveIcon,
            to: paths.reports.losses.getHref(links),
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

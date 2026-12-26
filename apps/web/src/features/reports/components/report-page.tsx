import type { ReactNode } from "react"

import { StoreScope } from "@/components/current-store/store-scope"
import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"

import {
  useReportFilters,
  type ReportFilters,
} from "../hooks/use-report-filters"
import { MonthStepper } from "./month-stepper"
import { ReportNoStore } from "./report-no-store"

/**
 * A report's frame: title, the way back to where it was opened from (else
 * Relatórios, keeping the stores and the month), the stores it adds up and,
 * `byMonth`, the month; then the report for those filters.
 *
 * @example <ReportPage title="Perdas" byMonth>{({ month, storeId }) => <Losses … />}</ReportPage>
 */
export function ReportPage(props: {
  title: string
  description?: string
  byMonth?: boolean
  children: (filters: ReportFilters) => ReactNode
}) {
  const { store } = useCurrentStore()
  const filters = useReportFilters()
  const { scope } = filters
  return (
    <Page
      title={props.title}
      description={props.description}
      back={{
        to: paths.reports.index.getHref(filters.links),
        label: "Relatórios",
      }}
    >
      {store === null ? (
        <ReportNoStore />
      ) : (
        <>
          <div className="flex flex-col gap-4">
            <StoreScope all={scope.all} onShowAll={scope.showAll} />
            {props.byMonth && (
              <MonthStepper
                month={filters.month}
                current={filters.currentMonth}
                onChange={filters.showMonth}
              />
            )}
          </div>
          {props.children(filters)}
        </>
      )}
    </Page>
  )
}

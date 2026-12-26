import { useLocation, useSearchParams } from "react-router"

import { useStoreScope } from "@/components/current-store/use-store-scope"
import { MONTH_PARAM } from "@/config/paths"
import { companyToday } from "@/utils/expiry"

import { chosenMonth, monthOf } from "../utils/report-month"

/**
 * What a report shows, kept in the address: the stores (`?lojas=todas`,
 * the app's store scope) and the month (`?mes=2026-11`, absent = the
 * current one). `links` carries both to
 * another report of the month.
 *
 * @example const { scope, month, links } = useReportFilters()
 */
export function useReportFilters() {
  const scope = useStoreScope()
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const today = companyToday()
  const chosen = chosenMonth(params.get(MONTH_PARAM), today)
  const showMonth = (month: string) =>
    setParams(
      (current) => {
        const query = new URLSearchParams(current)
        if (month === monthOf(today)) query.delete(MONTH_PARAM)
        else query.set(MONTH_PARAM, month)
        return query
      },
      // The state too: it says where the page was opened from (`useWayBack`).
      { replace: true, state }
    )
  return {
    scope,
    storeId: scope.storeId,
    /** The month shown. */
    month: chosen ?? monthOf(today),
    /** The month to ask the API for: null = the current one, on its clock. */
    chosenMonth: chosen,
    currentMonth: monthOf(today),
    showMonth,
    links: { allStores: scope.all, month: chosen },
  }
}

export type ReportFilters = ReturnType<typeof useReportFilters>

import type { MonthReport } from "@/types/api"
import { formatBrl, formatSignedBrl } from "@/utils/money"

import { countDifference, moneyDifference } from "../utils/month-comparison"
import { monthName, periodWords } from "../utils/report-month"
import { FigureList, FigureRow, ReportSection } from "./report-parts"

/**
 * The month before (as many days of it as this one has so far), with how
 * far this month is from it. A fact, not a verdict: no arrows, no colors.
 *
 * @example {canCompare(report) && <MonthComparison report={report} />}
 */
export function MonthComparison({ report }: { report: MonthReport }) {
  const { current, previous } = report
  const year = Number(report.month.slice(0, 4))
  const now = report.finished ? `Em ${monthName(report.month)}` : "Neste mês"
  const before = previous.profit_cents
  const profit = current.profit_cents
  return (
    <ReportSection
      id="comparison"
      title="Mês anterior"
      aside={`De ${periodWords(previous.period, year)}`}
    >
      <FigureList>
        <FigureRow
          label="Vendido"
          value={formatBrl(previous.sold_cents)}
          note={`${now}, ${moneyDifference(current.sold_cents, previous.sold_cents)}`}
        />
        <FigureRow
          label="Vendas"
          value={String(previous.sale_count)}
          note={`${now}, ${countDifference(current.sale_count, previous.sale_count)}`}
        />
        {before !== null && profit !== null && (
          <FigureRow
            label="Lucro das vendas"
            value={formatSignedBrl(before)}
            note={`${now}, ${moneyDifference(profit, before)}`}
          />
        )}
      </FigureList>
    </ReportSection>
  )
}

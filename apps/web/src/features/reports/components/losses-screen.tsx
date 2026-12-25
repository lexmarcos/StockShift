import type {
  LossesReport,
  ReasonTotal,
  WriteOffReason,
  WrittenOffUnits,
} from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useLosses } from "../api/get-losses"
import type { ReportFilters } from "../hooks/use-report-filters"
import { monthDays, monthTitle } from "../utils/report-month"
import { ReportPage } from "./report-page"
import {
  BigFigure,
  EmptyReport,
  FigureList,
  FigureRow,
  ReportNote,
  ReportResult,
  ReportSection,
} from "./report-parts"

type ReasonLabel = (reason: WriteOffReason) => string

function Reasons(props: {
  reasons: readonly ReasonTotal[]
  reasonLabel: ReasonLabel
}) {
  return (
    <FigureList>
      {props.reasons
        .filter(({ total }) => total.units > 0)
        .map(({ reason, total }) => (
          <FigureRow
            key={reason}
            label={props.reasonLabel(reason)}
            value={unitCount(total.units)}
            note={
              total.cost_cents === null
                ? undefined
                : `custo ${formatBrl(total.cost_cents)}`
            }
          />
        ))}
    </FigureList>
  )
}

/** At cost when she may see it; else how many units. */
function Total(props: { label: string; total: WrittenOffUnits }) {
  const { units, cost_cents } = props.total
  const count = unitCount(units)
  return (
    <dl>
      {cost_cents === null ? (
        <BigFigure label={props.label} value={count} />
      ) : (
        <BigFigure
          label={props.label}
          value={formatBrl(cost_cents)}
          note={`${count}, pelo que custou`}
        />
      )}
    </dl>
  )
}

function LossesFigures(props: {
  report: LossesReport
  month: string
  reasonLabel: ReasonLabel
}) {
  const { report, reasonLabel } = props
  const { lost, given_or_used, reasons } = report
  const month = monthTitle(props.month)
  if (lost.units + given_or_used.units === 0)
    return (
      <EmptyReport title={`Nenhuma baixa em ${month}`}>
        Quando você der baixa num produto avariado, vencido ou perdido, a perda
        aparece aqui. Brindes e uso próprio ficam separados.
      </EmptyReport>
    )
  return (
    <>
      <ReportSection id="lost" title="O que se perdeu">
        {lost.units === 0 ? (
          <p className="text-base">Nenhuma perda em {month}.</p>
        ) : (
          <>
            <Total label="Total perdido" total={lost} />
            <Reasons
              reasons={reasons.filter(({ is_loss }) => is_loss)}
              reasonLabel={reasonLabel}
            />
          </>
        )}
      </ReportSection>
      {given_or_used.units > 0 && (
        <ReportSection id="given" title="Brindes e uso próprio">
          <Total label="Dado ou usado" total={given_or_used} />
          <Reasons
            reasons={reasons.filter(({ is_loss }) => !is_loss)}
            reasonLabel={reasonLabel}
          />
          <ReportNote>
            Foi uma escolha, não uma perda: não soma no total acima.
          </ReportNote>
        </ReportSection>
      )}
    </>
  )
}

function LossesContent(props: {
  filters: ReportFilters
  reasonLabel: ReasonLabel
}) {
  const { month, storeId } = props.filters
  const losses = useLosses({ period: monthDays(month), storeId })
  return (
    <ReportResult query={losses} label="Carregando as perdas">
      {(report) => (
        <LossesFigures
          report={report}
          month={month}
          reasonLabel={props.reasonLabel}
        />
      )}
    </ReportResult>
  )
}

/**
 * "Perdas": the month's write-offs by reason, what was lost apart from what
 * was given away or used.
 *
 * @example <LossesScreen reasonLabel={writeOffReasonWords} />
 */
export function LossesScreen({ reasonLabel }: { reasonLabel: ReasonLabel }) {
  return (
    <ReportPage title="Perdas" byMonth>
      {(filters) => (
        <LossesContent filters={filters} reasonLabel={reasonLabel} />
      )}
    </ReportPage>
  )
}

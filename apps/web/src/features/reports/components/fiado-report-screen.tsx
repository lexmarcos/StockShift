import type { ReactNode } from "react"
import { Link } from "react-router"

import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import { useUser } from "@/lib/auth"
import { hasAnyPermission, SALES_READERS } from "@/lib/authorization"
import { cn } from "@/lib/utils"
import type { FiadoCustomer, FiadoReport } from "@/types/api"
import { daysLateWords } from "@/utils/dates"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { useFiadoReport } from "../api/get-fiado-report"
import { ReportPage } from "./report-page"
import {
  BigFigure,
  EmptyReport,
  FigureList,
  FigureRow,
  ReportNote,
  ReportResult,
  ReportRows,
  ReportSection,
} from "./report-parts"

/** A way to talk to the customer (the sales feature's WhatsApp button). */
type RenderContact = (customer: { name: string; phone: string }) => ReactNode

function dueWords(item: FiadoCustomer, today: string): string {
  const late = item.late_installments
  if (late === 1) return `1 parcela atrasada ${daysLateWords(item.days_late)}`
  if (late > 1)
    return `${late} parcelas atrasadas, a mais antiga ${daysLateWords(item.days_late)}`
  if (item.next_due_on == null) return "Sem parcela em aberto"
  return item.next_due_on === today
    ? "Próxima parcela vence hoje"
    : `Próxima parcela em ${formatDay(item.next_due_on)}`
}

/**
 * The late amount stands out beside the name, being what to ask for now.
 * With nothing late, all they owe is written out ("ao todo"): alone beside
 * the next installment's date it read as what is due that day.
 */
function Debt({ item, today }: { item: FiadoCustomer; today: string }) {
  const late = item.late_cents > 0
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 tabular-nums">
      <span className="flex flex-wrap items-baseline justify-between gap-x-4 text-base font-medium">
        <span className="min-w-0 break-words">{item.customer.name}</span>
        {late && <span className="ml-auto">{formatBrl(item.late_cents)}</span>}
      </span>
      {!late && (
        <span className="text-base">
          Deve {formatBrl(item.balance_cents)} ao todo
        </span>
      )}
      <span className="text-sm text-muted-foreground">
        {dueWords(item, today)}
      </span>
      {late && item.balance_cents !== item.late_cents && (
        <span className="text-sm text-muted-foreground">
          Deve {formatBrl(item.balance_cents)} ao todo
        </span>
      )}
    </span>
  )
}

function CustomerRow(props: {
  item: FiadoCustomer
  today: string
  opens: boolean
  renderContact: RenderContact
}) {
  const { item } = props
  const { customer, phone } = item
  const content = <Debt item={item} today={props.today} />
  const state = useComingFrom("Fiado")
  return (
    <li className="flex items-stretch border-b last:border-b-0">
      {props.opens ? (
        <Link
          to={paths.sales.customer.getHref(customer.id)}
          state={state}
          className={cn(ROW_LINK_CLASS, "min-w-0 flex-1")}
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-h-16 min-w-0 flex-1 items-center px-4 py-3">
          {content}
        </div>
      )}
      {phone && (
        <span className="flex items-center pr-3">
          {props.renderContact({ name: customer.name, phone })}
        </span>
      )}
    </li>
  )
}

function CustomerSection(props: {
  id: string
  title: string
  items: readonly FiadoCustomer[]
  today: string
  renderContact: RenderContact
}) {
  // The account is a sales page: a role with only the reports can't open it.
  const opens = hasAnyPermission(useUser(), SALES_READERS)
  if (props.items.length === 0) return null
  return (
    <ReportSection id={props.id} title={props.title}>
      <ReportRows label={props.title}>
        {props.items.map((item) => (
          <CustomerRow
            key={item.customer.id}
            item={item}
            today={props.today}
            opens={opens}
            renderContact={props.renderContact}
          />
        ))}
      </ReportRows>
    </ReportSection>
  )
}

/** Her decision (2026-12-25): older debts stay on paper, so nothing here offers to type them in. */
function OnlyFromTheApp() {
  return (
    <ReportNote>
      Só entra aqui o fiado vendido no app. O que já deviam antes continua no
      seu caderno.
    </ReportNote>
  )
}

function Totals({ report }: { report: FiadoReport }) {
  return (
    <div className="flex flex-col gap-4">
      <dl>
        <BigFigure label="A receber" value={formatBrl(report.balance_cents)} />
      </dl>
      <FigureList>
        <FigureRow
          label="Atrasado"
          value={
            report.late_cents === 0 ? "Nada" : formatBrl(report.late_cents)
          }
        />
        <FigureRow
          label="Vence nos próximos 7 dias"
          value={
            report.due_soon_cents === 0
              ? "Nada"
              : formatBrl(report.due_soon_cents)
          }
          note={`De ${formatDay(report.due_soon.from)} a ${formatDay(report.due_soon.to)}`}
        />
      </FigureList>
      <OnlyFromTheApp />
    </div>
  )
}

function FiadoContent(props: {
  storeId: string | null
  renderContact: RenderContact
}) {
  const fiado = useFiadoReport(props.storeId)
  return (
    <ReportResult query={fiado} label="Carregando o fiado">
      {({ pages }) => {
        const items = pages.flatMap((page) => page.items)
        const [page] = pages
        if (!page || items.length === 0)
          return (
            <>
              <EmptyReport title="Ninguém deve fiado">
                Quando uma venda for no fiado, quem deve, quanto e até quando
                aparecem aqui.
              </EmptyReport>
              <OnlyFromTheApp />
            </>
          )
        const late = items.filter((item) => item.late_cents > 0)
        const onTime = items.filter((item) => item.late_cents === 0)
        const { renderContact } = props
        // The API's clock: its week starts today.
        const today = page.due_soon.from
        return (
          <>
            <Totals report={page} />
            <CustomerSection
              id="late"
              title="Atrasados"
              items={late}
              today={today}
              renderContact={renderContact}
            />
            <CustomerSection
              id="on-time"
              title="Em dia"
              items={onTime}
              today={today}
              renderContact={renderContact}
            />
            {fiado.hasNextPage && (
              <LoadMoreButton
                loading={fiado.isFetchingNextPage}
                onLoad={() => void fiado.fetchNextPage()}
              />
            )}
          </>
        )
      }}
    </ReportResult>
  )
}

/**
 * "Fiado": what customers owe, what is late and what is due this week,
 * then who, the late ones first; each opens their account. `renderContact`
 * draws the button that opens a conversation, for who has a phone.
 *
 * @example <FiadoReportScreen renderContact={(c) => <CustomerChatButton {...c} />} />
 */
export function FiadoReportScreen({
  renderContact,
}: {
  renderContact: RenderContact
}) {
  return (
    <ReportPage title="Fiado">
      {({ storeId }) => (
        <FiadoContent storeId={storeId} renderContact={renderContact} />
      )}
    </ReportPage>
  )
}

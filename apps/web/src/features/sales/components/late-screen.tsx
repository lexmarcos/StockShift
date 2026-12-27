import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { LateCustomer } from "@/types/api"
import { daysLateWords } from "@/utils/dates"
import { lateDebtWords } from "@/utils/late-debt-words"
import { formatBrl } from "@/utils/money"

import { useLateReceivables } from "../api/get-late-receivables"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { formatPhone } from "../utils/phone"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }
const LABEL = "Clientes com fiado atrasado"

/** An old debt alone needs no "a mais antiga": there is nothing to compare. */
function lateRowWords(late: LateCustomer): string {
  const days = daysLateWords(late.days_late)
  const words = lateDebtWords(late)
  return late.late_old_debts === 1 && late.late_installments === 0
    ? `${words} ${days}`
    : `${words} · a mais antiga ${days}`
}

function LateRow({ late }: { late: LateCustomer }) {
  const state = useComingFrom("Fiado atrasado")
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.sales.customer.getHref(late.customer.id)}
        state={state}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">{late.customer.name}</span>
          <span className="text-sm text-muted-foreground">
            {lateRowWords(late)}
          </span>
          {late.phone && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {formatPhone(late.phone)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base font-medium tabular-nums">
            {formatBrl(late.late_cents)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            deve {formatBrl(late.balance_cents)}
          </span>
        </span>
      </Link>
    </li>
  )
}

function LateList() {
  const late = useLateReceivables()
  if (late.isPending) return <ListSkeleton label="Carregando os atrasados" />
  if (late.isError)
    return (
      <ListFailure
        error={late.error}
        onRetry={() => void late.refetch()}
        describe={salesErrorMessage}
      />
    )
  const items = late.data.pages.flatMap((page) => page.items)
  if (items.length === 0)
    return (
      <p className="text-base text-muted-foreground">
        Ninguém com fiado atrasado nas suas lojas.
      </p>
    )
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label={LABEL}
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {items.map((item) => (
          <LateRow key={item.customer.id} late={item} />
        ))}
      </ul>
      {late.hasNextPage && (
        <LoadMoreButton
          loading={late.isFetchingNextPage}
          onLoad={() => void late.fetchNextPage()}
        />
      )}
    </div>
  )
}

/**
 * "Fiado atrasado": customers with installments or old debts past due
 * in her stores, the longest overdue first, 30 at a time ("Carregar mais"):
 * who, how many of each, how many days the oldest is late, the late amount and
 * everything they owe. Each row opens the customer (their fiado and
 * "Receber pagamento").
 *
 * @example <LateScreen />
 */
export function LateScreen() {
  return (
    <Page title="Fiado atrasado" back={BACK}>
      <p className="text-base text-muted-foreground">
        Quem tem parcela ou dívida antiga vencida, a mais atrasada primeiro.
      </p>
      <LateList />
    </Page>
  )
}

import type { UseQueryResult } from "@tanstack/react-query"
import { useEffect, useEffectEvent, type ReactNode } from "react"
import { Link, useLocation, useNavigate } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type {
  AccountInstallment,
  CustomerAccount,
  OldDebtView,
  ReceivedPayment,
} from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { settledLines } from "../utils/account-words"
import { happenedWhen, recordedLater } from "../utils/business-day"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { installmentName } from "../utils/installment-words"
import { isOwing } from "../utils/old-debt-words"
import { cardWords } from "../utils/payment-methods"
import { receiptAsked } from "../utils/waiting-payment"
import { InstallmentItem } from "./installment-item"
import { OldDebtItem } from "./old-debt-item"
import { PaymentReceiptOverlay } from "./receipt-payment-overlay"
import { VoidOldDebtOverlay } from "./void-old-debt-overlay"

/** Whether the account has anything to show: some fiado or old debt, ever. */
export function hasFiado(account: CustomerAccount): boolean {
  return (
    account.old_debts.length > 0 ||
    account.installments.length > 0 ||
    account.payments.length > 0
  )
}

/**
 * The customer's fiado on their page: "Deve R$ X" and the late part, what
 * is still to pay in the order payments settle it (old debts, then
 * installments), the paid and cancelled ones, and the payments received
 * with what each settled. Its own query: a failure here leaves the rest of
 * the page. Nothing shows for someone who never owed anything.
 *
 * @example <CustomerFiado account={useCustomerAccount(customer.id)} />
 */
export function CustomerFiado({
  account,
}: {
  account: UseQueryResult<CustomerAccount>
}) {
  if (account.isPending)
    return <ListSkeleton label="Carregando o fiado do cliente" />
  if (account.isError)
    return (
      <ListFailure
        error={account.error}
        onRetry={() => void account.refetch()}
        describe={salesErrorMessage}
      />
    )
  if (!hasFiado(account.data)) return null
  return <AccountContent account={account.data} />
}

type Debts = Pick<CustomerAccount, "old_debts" | "installments">

function AccountContent({ account }: { account: CustomerAccount }) {
  const { task, key, start, overlay } = useOverlayTask<OldDebtView>()
  const canVoid = hasPermission(useUser(), PERMISSIONS.salesCancel)
  const debtsWhere = (owing: boolean): Debts => ({
    old_debts: account.old_debts.filter((debt) => isOwing(debt) === owing),
    installments: account.installments.filter(
      ({ installment }) => isOwing(installment) === owing
    ),
  })
  const onVoid = canVoid ? start : null
  return (
    <section aria-labelledby="customer-fiado" className="flex flex-col gap-4">
      <h2 id="customer-fiado" className="text-lg font-medium">
        Fiado
      </h2>
      <Balance account={account} />
      <DebtList label="A pagar" debts={debtsWhere(true)} onVoid={onVoid} />
      <DebtList
        label="Pagas e canceladas"
        debts={debtsWhere(false)}
        onVoid={null}
      />
      <Payments account={account} />
      {task && <VoidOldDebtOverlay key={key} {...overlay} debt={task} />}
    </section>
  )
}

function Balance({ account }: { account: CustomerAccount }) {
  if (account.balance_cents === 0)
    return <p className="text-base">Nada a pagar no fiado.</p>
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-lg font-medium tabular-nums">
        Deve {formatBrl(account.balance_cents)}
      </p>
      <p className="text-base tabular-nums">
        {account.late_cents > 0
          ? `${formatBrl(account.late_cents)} atrasado`
          : "Nada atrasado"}
      </p>
    </div>
  )
}

/** Old debts first: a payment settles them before any installment. */
function DebtList(props: {
  label: string
  debts: Debts
  onVoid: ((debt: OldDebtView) => void) | null
}) {
  const { old_debts, installments } = props.debts
  const { onVoid } = props
  if (old_debts.length + installments.length === 0) return null
  return (
    <DebtRows label={props.label}>
      {old_debts.map((debt) => (
        <OldDebtItem
          key={debt.id}
          debt={debt}
          onVoid={onVoid && (() => onVoid(debt))}
        />
      ))}
      {installments.map((line) => (
        <InstallmentItem
          key={`${line.sale_id}:${line.installment.number}`}
          title={installmentName(
            line.installment.number,
            line.installment_count
          )}
          context={<SaleLink line={line} />}
          installment={line.installment}
        />
      ))}
    </DebtRows>
  )
}

function DebtRows(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-base font-medium">{props.label}</h3>
      <ul
        aria-label={props.label}
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {props.children}
      </ul>
    </div>
  )
}

/** The sale an installment belongs to: its day and store. */
function SaleLink({ line }: { line: AccountInstallment }) {
  const day = formatDay(line.sold_on)
  return (
    <Link
      to={paths.sales.sale.getHref(line.sale_id)}
      className="text-sm text-link underline-offset-4 hover:underline"
    >
      Venda de {day} em {line.store.name}
    </Link>
  )
}

/**
 * Opens the receipt a toast's "Ver recibo" asked for (`openReceiptState`),
 * once the account lists that payment; asked once, it leaves the router
 * state, so a reload doesn't open it again.
 */
function useAskedReceipt(
  payments: readonly ReceivedPayment[],
  open: (payment: ReceivedPayment) => void
) {
  const { pathname, ...location } = useLocation()
  const navigate = useNavigate()
  const asked = receiptAsked(location.state)
  const payment = payments.find(({ id }) => id === asked)
  const openNow = useEffectEvent(open)
  useEffect(() => {
    if (!payment) return
    openNow(payment)
    void navigate(pathname, { replace: true, state: null })
  }, [payment, navigate, pathname])
}

function Payments({ account }: { account: CustomerAccount }) {
  const { task, key, start, overlay } = useOverlayTask<ReceivedPayment>()
  useAskedReceipt(account.payments, start)
  if (account.payments.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-base font-medium">Pagamentos recebidos</h3>
      <ul
        aria-label="Pagamentos recebidos"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {account.payments.map((payment) => (
          <PaymentItem
            key={payment.id}
            payment={payment}
            account={account}
            onReceipt={() => start(payment)}
          />
        ))}
      </ul>
      {task && (
        <PaymentReceiptOverlay
          key={key}
          {...overlay}
          payment={task}
          account={account}
        />
      )}
    </div>
  )
}

function PaymentItem(props: {
  payment: ReceivedPayment
  account: CustomerAccount
  onReceipt: () => void
}) {
  const { payment } = props
  const when = happenedWhen(payment.received_on, payment.received_at)
  const later = recordedLater(payment.received_on, payment.received_at)
  return (
    <li className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0">
      <span className="flex justify-between gap-3 text-base font-medium tabular-nums">
        <span>{cardWords(payment.method, payment.card_installments)}</span>
        <span>{formatBrl(payment.amount_cents)}</span>
      </span>
      <span className="text-sm text-muted-foreground">
        {when} · {payment.store.name} · {payment.received_by.display_name}
        {later && ` · Registrado em ${later}`}
      </span>
      {payment.note && <span className="text-sm">{payment.note}</span>}
      <ul
        aria-label={`O que o pagamento de ${formatBrl(payment.amount_cents)} quitou`}
        className="flex flex-col gap-0.5"
      >
        {settledLines(payment, props.account).map((line) => (
          <li key={line.key} className="text-sm tabular-nums">
            {line.words}
          </li>
        ))}
      </ul>
      <Button
        variant="outline"
        className="self-start"
        aria-label={`Recibo do pagamento de ${formatBrl(payment.amount_cents)} em ${when}`}
        onClick={props.onReceipt}
      >
        Recibo
      </Button>
    </li>
  )
}

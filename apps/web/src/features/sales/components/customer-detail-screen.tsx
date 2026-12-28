import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import { useShowToast } from "@/lib/toasts"
import type { Customer, CustomerAccount } from "@/types/api"

import { useCustomer } from "../api/get-customer"
import { useCustomerAccount } from "../api/get-customer-account"
import { useSetCustomerArchived } from "../api/set-customer-archived"
import { useWaitingPayment } from "../hooks/use-waiting-payment"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { standingOldDebt } from "../utils/old-debt-words"
import { formatPhone } from "../utils/phone"
import { CustomerFiado } from "./customer-fiado"
import { ReceivePaymentOverlay } from "./receive-payment-overlay"
import { SaleList } from "./sale-list"
import { WaitingPaymentNotice } from "./waiting-payment-notice"

const CUSTOMERS = { to: paths.sales.customers.getHref(), label: "Clientes" }

/**
 * "Arquivar cliente" / "Reativar cliente": reversible, so it doesn't ask;
 * the toast offers "Desfazer".
 */
function ArchiveButton({ customer }: { customer: Customer }) {
  const notify = useShowToast()
  const change = useSetCustomerArchived()
  const set = (archived: boolean, offerUndo: boolean) =>
    change.mutate(
      { customerId: customer.id, archived },
      {
        onSuccess: () =>
          notify({
            tone: "success",
            title: archived ? "Cliente arquivado" : "Cliente reativado",
            action: offerUndo
              ? { label: "Desfazer", onAction: () => set(!archived, false) }
              : undefined,
          }),
        onError: (error) =>
          notify({ tone: "error", title: salesErrorMessage(error) }),
      }
    )
  return (
    <Button
      variant="outline"
      size="lg"
      disabled={change.isPending}
      aria-busy={change.isPending}
      onClick={() => set(!customer.archived, true)}
    >
      {customer.archived ? "Reativar cliente" : "Arquivar cliente"}
    </Button>
  )
}

function EditLink(props: { customer: Customer; primary: boolean }) {
  return (
    <Link
      to={paths.sales.editCustomer.getHref(props.customer.id)}
      className={buttonVariants({
        size: "lg",
        variant: props.primary ? "default" : "outline",
      })}
    >
      Editar cliente
    </Link>
  )
}

/**
 * "Receber pagamento" when she sells, works in a store and the customer
 * owes: then it's the page's main action and "Editar cliente" moves down.
 * A payment with no answer yet can always be checked, even when it settled
 * everything they owed.
 */
function useReceiving(customer: Customer) {
  const user = useUser()
  const { store } = useCurrentStore()
  const account = useCustomerAccount(customer.id)
  const { task, key, start, overlay } = useOverlayTask<"receive">()
  const owes = (account.data?.balance_cents ?? 0) > 0
  const can = hasPermission(user, PERMISSIONS.salesCreate) && store !== null
  const { waiting } = useWaitingPayment(customer.id)
  // One that waits goes again to the store it was sent to.
  const storeId = store?.id ?? waiting?.store_id
  const element = task && account.data && storeId !== undefined && (
    <ReceivePaymentOverlay
      key={key}
      {...overlay}
      account={account.data}
      storeId={storeId}
    />
  )
  return {
    account,
    offered: can && owes,
    /** Sent, with no answer yet; while the overlay is open, it says so. */
    waiting:
      hasPermission(user, PERMISSIONS.salesCreate) && !task ? waiting : null,
    start: () => start("receive"),
    element,
  }
}

/**
 * Whether "Registrar dívida antiga" can work: she may, in the store she is
 * in, for an active customer with none standing there (one per store).
 */
function useCanRecordOldDebt(
  customer: Customer,
  account: CustomerAccount | undefined
): boolean {
  const user = useUser()
  const { store } = useCurrentStore()
  if (!hasPermission(user, PERMISSIONS.salesCancel)) return false
  if (customer.archived || !store || !account) return false
  return standingOldDebt(account, store.id) === undefined
}

function CustomerContent({ customer }: { customer: Customer }) {
  const user = useUser()
  const canEdit = hasPermission(user, PERMISSIONS.salesCreate)
  const receiving = useReceiving(customer)
  const canRecord = useCanRecordOldDebt(customer, receiving.account.data)
  return (
    <Page
      title={customer.name}
      back={CUSTOMERS}
      primaryAction={
        receiving.offered ? (
          <Button size="lg" onClick={receiving.start}>
            Receber pagamento
          </Button>
        ) : (
          canEdit && <EditLink customer={customer} primary />
        )
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
        <dt className="text-muted-foreground">Telefone</dt>
        <dd className="tabular-nums">
          {customer.phone ? formatPhone(customer.phone) : "Sem telefone"}
        </dd>
        {customer.archived && (
          <>
            <dt className="text-muted-foreground">Situação</dt>
            <dd>Arquivado: não pode ser escolhido em novas vendas</dd>
          </>
        )}
      </dl>
      {receiving.waiting && receiving.account.data && (
        <WaitingPaymentNotice
          payment={receiving.waiting}
          onCheck={receiving.start}
        />
      )}
      <CustomerFiado account={receiving.account} />
      <section aria-labelledby="customer-sales" className="flex flex-col gap-3">
        <h2 id="customer-sales" className="text-lg font-medium">
          Compras
        </h2>
        <SaleList
          filters={{ storeId: null, customerId: customer.id }}
          label="Compras"
          empty="Nenhuma compra nas suas lojas ainda."
          showStore
        />
      </section>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {canRecord && (
          <Link
            to={paths.sales.recordOldDebt.getHref(customer.id)}
            className={buttonVariants({ size: "lg", variant: "outline" })}
          >
            Registrar dívida antiga
          </Link>
        )}
        {receiving.offered && <EditLink customer={customer} primary={false} />}
        {canEdit && <ArchiveButton customer={customer} />}
      </div>
      {receiving.element}
    </Page>
  )
}

/**
 * One customer: phone, whether archived, their fiado (balance, the late
 * part, old debts, installments, payments received) and their purchases in the stores
 * she reaches (newest first). "Editar cliente" and "Arquivar cliente" /
 * "Reativar cliente" with `sales.create`; "Receber pagamento" (the main
 * action while they owe) with `sales.create` and a current store, received
 * in that store; "Registrar dívida antiga" with `sales.cancel` while the
 * current store has none of theirs.
 *
 * @example <CustomerDetailScreen customerId="c-1" />
 */
export function CustomerDetailScreen({ customerId }: { customerId: string }) {
  return (
    <QueryPage
      query={useCustomer(customerId)}
      title="Cliente"
      back={CUSTOMERS}
      describe={salesErrorMessage}
    >
      {(customer) => <CustomerContent customer={customer} />}
    </QueryPage>
  )
}

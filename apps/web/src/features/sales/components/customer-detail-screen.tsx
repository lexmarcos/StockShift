import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useShowToast } from "@/lib/toasts"
import type { Customer } from "@/types/api"

import { useCustomer } from "../api/get-customer"
import { useSetCustomerArchived } from "../api/set-customer-archived"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { formatPhone } from "../utils/phone"
import { SaleList } from "./sale-list"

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

function CustomerContent({ customer }: { customer: Customer }) {
  const user = useUser()
  const canEdit = hasPermission(user, PERMISSIONS.salesCreate)
  return (
    <Page
      title={customer.name}
      back={CUSTOMERS}
      primaryAction={
        canEdit && (
          <Link
            to={paths.sales.editCustomer.getHref(customer.id)}
            className={buttonVariants({ size: "lg" })}
          >
            Editar cliente
          </Link>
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
      {canEdit && (
        <div className="flex">
          <ArchiveButton customer={customer} />
        </div>
      )}
    </Page>
  )
}

/**
 * One customer: phone, whether archived, and their purchases in the stores
 * she reaches (newest first). "Editar cliente" and "Arquivar cliente" /
 * "Reativar cliente" with `sales.create`.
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

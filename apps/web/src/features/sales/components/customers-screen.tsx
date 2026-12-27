import { useState, type ReactNode } from "react"
import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Customer } from "@/types/api"

import { useCustomers } from "../api/get-customers"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { formatPhone } from "../utils/phone"
import { CustomerSearchBox } from "./customer-search-box"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }

function CustomerRow({ customer }: { customer: Customer }) {
  const state = useComingFrom("Clientes")
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.sales.customer.getHref(customer.id)}
        state={state}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">{customer.name}</span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {customer.phone ? formatPhone(customer.phone) : "Sem telefone"}
          </span>
        </span>
      </Link>
    </li>
  )
}

function CustomerItems(props: { search: string; archived: boolean }) {
  const customers = useCustomers(props)
  if (customers.isPending) return <ListSkeleton label="Carregando clientes" />
  if (customers.isError)
    return (
      <ListFailure
        error={customers.error}
        onRetry={() => void customers.refetch()}
        describe={salesErrorMessage}
      />
    )
  const items = customers.data.pages.flatMap((page) => page.items)
  if (items.length === 0)
    return (
      <p className="text-base text-muted-foreground">{emptyWords(props)}</p>
    )
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label="Clientes"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {items.map((customer) => (
          <CustomerRow key={customer.id} customer={customer} />
        ))}
      </ul>
      {customers.hasNextPage && (
        <LoadMoreButton
          loading={customers.isFetchingNextPage}
          onLoad={() => void customers.fetchNextPage()}
        />
      )}
    </div>
  )
}

function emptyWords(props: { search: string; archived: boolean }): string {
  if (props.search) return `Nenhum cliente com “${props.search}”.`
  if (props.archived) return "Nenhum cliente arquivado."
  return "Nenhum cliente ainda. Cadastre quem compra para achar as vendas de cada um."
}

function ArchivedSwitch(props: {
  archived: boolean
  onChange: (archived: boolean) => void
}) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Clientes mostrados</legend>
      <Button
        variant="outline"
        aria-pressed={!props.archived}
        onClick={() => props.onChange(false)}
      >
        Ativos
      </Button>
      <Button
        variant="outline"
        aria-pressed={props.archived}
        onClick={() => props.onChange(true)}
      >
        Arquivados
      </Button>
    </fieldset>
  )
}

/**
 * "Clientes": the company's customers by name (every store shares them),
 * searched by name or phone; "Arquivados" lists the archived ones. Each
 * opens its page. "Novo cliente" with `sales.create`; "Importar ficha" (a
 * paper card's old debt) with `sales.cancel`.
 *
 * @example <CustomersScreen />
 */
export function CustomersScreen() {
  const user = useUser()
  const canEdit = hasPermission(user, PERMISSIONS.salesCreate)
  const [search, setSearch] = useState("")
  const [archived, setArchived] = useState(false)
  const action: ReactNode = canEdit && (
    <Link
      to={paths.sales.newCustomer.getHref()}
      className={buttonVariants({ size: "lg" })}
    >
      Novo cliente
    </Link>
  )
  const canImport = hasPermission(user, PERMISSIONS.salesCancel)
  return (
    <Page title="Clientes" back={BACK} primaryAction={action}>
      <div className="flex flex-col gap-3">
        <CustomerSearchBox initial="" onSearch={setSearch} />
        <div className="flex flex-wrap justify-between gap-2">
          <ArchivedSwitch archived={archived} onChange={setArchived} />
          {canImport && (
            <Link
              to={paths.sales.importCard.getHref()}
              className={buttonVariants({ variant: "ghost" })}
            >
              Importar ficha
            </Link>
          )}
        </div>
      </div>
      <CustomerItems search={search} archived={archived} />
    </Page>
  )
}

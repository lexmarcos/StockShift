import { useState } from "react"
import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"
import type { CustomerAccount, Store } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { useCustomerAccount } from "../api/get-customer-account"
import { useCardFile } from "../hooks/use-card-file"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { standingOldDebt } from "../utils/old-debt-words"
import { CardFilePicker } from "./card-file-picker"
import { OldDebtReviewPage } from "./old-debt-review-page"
import { OldDebtTypedPage } from "./old-debt-typed-page"
import { SaleNoStore } from "./sale-no-store"

const TITLE = "Registrar dívida antiga"
const CUSTOMERS = { to: paths.sales.customers.getHref(), label: "Clientes" }

type Way = "typed" | "file"

function WayChoice(props: { way: Way; onChange: (way: Way) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Como registrar</legend>
      <Button
        variant="outline"
        aria-pressed={props.way === "typed"}
        onClick={() => props.onChange("typed")}
      >
        Digitar
      </Button>
      <Button
        variant="outline"
        aria-pressed={props.way === "file"}
        onClick={() => props.onChange("file")}
      >
        Usar arquivo da ficha
      </Button>
    </fieldset>
  )
}

/** Why this customer can't get an old debt in this store, or null. */
function refusal(account: CustomerAccount, store: Store): string | null {
  if (account.customer.archived)
    return "Este cadastro está arquivado. Reative antes de registrar a dívida."
  const debt = standingOldDebt(account, store.id)
  if (!debt) return null
  return `Já existe uma dívida antiga em ${store.name}: ${formatBrl(debt.amount_cents)}, saldo de ${formatDay(debt.as_of)}. Só cabe uma por loja.`
}

function RecordWays(props: { account: CustomerAccount; store: Store }) {
  const { store } = props
  const { customer } = props.account
  const [way, setWay] = useState<Way>("typed")
  const { chosen, choose, forget } = useCardFile()
  const back = {
    to: paths.sales.customer.getHref(customer.id),
    label: customer.name,
  }
  const page = { title: TITLE, back }
  const choice = <WayChoice way={way} onChange={setWay} />
  const problem = refusal(props.account, store)
  if (problem)
    return (
      <Page {...page}>
        <p className="text-base">{problem}</p>
        <Link
          to={back.to}
          className={buttonVariants({
            variant: "outline",
            size: "lg",
            className: "self-start",
          })}
        >
          Voltar para {customer.name}
        </Link>
      </Page>
    )
  if (way === "typed")
    return (
      <OldDebtTypedPage
        {...page}
        customer={customer}
        store={store}
        choice={choice}
      />
    )
  if (chosen?.reading.ok)
    return (
      <OldDebtReviewPage
        key={chosen.draft}
        {...page}
        card={chosen.reading.card}
        store={store}
        customer={customer}
        onOtherFile={forget}
      />
    )
  return (
    <Page {...page} description={`${customer.name} · loja ${store.name}`}>
      {choice}
      <CardFilePicker
        refused={
          chosen && !chosen.reading.ok
            ? { fileName: chosen.name, refusal: chosen.reading.refusal }
            : null
        }
        onChoose={(file) => void choose(file)}
      />
    </Page>
  )
}

/**
 * "Registrar dívida antiga" of one customer in the current store: typed by
 * hand, or from a card file. It keeps the account it opened with: a failed
 * send refetches the account, which would otherwise take the draft (and its
 * idempotency key) off the screen.
 *
 * @example <RecordOldDebtScreen customerId="c-1" />
 */
export function RecordOldDebtScreen({ customerId }: { customerId: string }) {
  const { store } = useCurrentStore()
  const account = useCustomerAccount(customerId)
  const [opened, setOpened] = useState<CustomerAccount | null>(null)
  if (!opened && account.data) setOpened(account.data)
  if (!store)
    return (
      <Page title={TITLE} back={CUSTOMERS}>
        <SaleNoStore />
      </Page>
    )
  if (opened) return <RecordWays account={opened} store={store} />
  return (
    <QueryPage
      query={account}
      title={TITLE}
      back={CUSTOMERS}
      describe={salesErrorMessage}
    >
      {() => null}
    </QueryPage>
  )
}

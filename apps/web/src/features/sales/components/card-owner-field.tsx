import { useId, useState } from "react"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import type { Customer } from "@/types/api"

import { useCustomers } from "../api/get-customers"
import {
  useSuggestedCustomers,
  type CardPerson,
} from "../api/suggest-customers"
import { salesErrorMessage } from "../utils/describe-sales-error"
import type { DebtOwner } from "../utils/old-debt-draft"
import { formatPhone } from "../utils/phone"
import { CustomerSearchBox } from "./customer-search-box"

const NEW = "new"

type Props = {
  person: CardPerson
  owner: DebtOwner | null
  /** Registering takes `sales.create`; without it only who exists is offered. */
  canRegister: boolean
  problem: string | null
  disabled: boolean
  onChange: (owner: DebtOwner) => void
}

/** One choice as a card: the whole card is the target (thumb-sized). */
function OwnerCard(props: {
  value: string
  title: string
  description: string
}) {
  const id = useId()
  return (
    <FieldLabel htmlFor={id}>
      <Field orientation="horizontal">
        <FieldContent className="min-w-0">
          <FieldTitle id={`${id}-title`}>{props.title}</FieldTitle>
          <FieldDescription id={`${id}-description`}>
            {props.description}
          </FieldDescription>
        </FieldContent>
        <RadioGroupItem
          id={id}
          value={props.value}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-description`}
        />
      </Field>
    </FieldLabel>
  )
}

function customerWords(customer: Customer, person: CardPerson): string {
  if (!customer.phone) return "Sem telefone"
  const phone = formatPhone(customer.phone)
  return customer.phone === person.phone
    ? `${phone} · mesmo telefone da ficha`
    : phone
}

/** Who is chosen stays on screen when another search doesn't bring them. */
function withChosen(
  customers: readonly Customer[],
  owner: DebtOwner | null
): Customer[] {
  if (owner?.kind !== "registered") return [...customers]
  const { customer } = owner
  return customers.some((each) => each.id === customer.id)
    ? [...customers]
    : [customer, ...customers]
}

function Choices(props: Props & { customers: Customer[]; labelledBy: string }) {
  const { owner, person } = props
  const customers = withChosen(props.customers, owner)
  const choose = (value: unknown) => {
    if (value === NEW) return props.onChange({ kind: "new", person })
    const customer = customers.find((each) => each.id === value)
    if (customer) props.onChange({ kind: "registered", customer })
  }
  const chosen = owner?.kind === "registered" ? owner.customer.id : owner?.kind
  return (
    <RadioGroup
      aria-labelledby={props.labelledBy}
      value={chosen ?? ""}
      disabled={props.disabled}
      onValueChange={choose}
    >
      {customers.map((customer) => (
        <OwnerCard
          key={customer.id}
          value={customer.id}
          title={customer.name}
          description={customerWords(customer, person)}
        />
      ))}
      {props.canRegister && (
        <OwnerCard
          value={NEW}
          title={`Cadastrar ${person.name}`}
          description={
            person.phone
              ? `Cadastro novo, com o telefone ${formatPhone(person.phone)}`
              : "Cadastro novo, sem telefone"
          }
        />
      )}
    </RadioGroup>
  )
}

function Suggested(props: Props & { labelledBy: string }) {
  const suggested = useSuggestedCustomers(props.person)
  if (suggested.isPending) return <ListSkeleton label="Procurando a pessoa" />
  if (suggested.isError)
    return (
      <ListFailure
        error={suggested.error}
        onRetry={() => void suggested.refetch()}
        describe={salesErrorMessage}
      />
    )
  return (
    <>
      {suggested.data.length === 0 && (
        <p className="text-base text-muted-foreground">
          Ninguém parecido em Clientes.
        </p>
      )}
      <Choices {...props} customers={suggested.data} />
    </>
  )
}

function Found(props: Props & { labelledBy: string; search: string }) {
  const found = useCustomers({ search: props.search, archived: false })
  if (found.isPending) return <ListSkeleton label="Buscando clientes" />
  if (found.isError)
    return (
      <ListFailure
        error={found.error}
        onRetry={() => void found.refetch()}
        describe={salesErrorMessage}
      />
    )
  const customers = found.data.pages.flatMap((page) => page.items)
  return (
    <>
      {customers.length === 0 && (
        <p className="text-base text-muted-foreground">
          Nenhum cliente com “{props.search}”.
        </p>
      )}
      <Choices {...props} customers={customers} />
      {found.hasNextPage && (
        <p className="text-base text-muted-foreground">
          Há mais gente com “{props.search}”. Continue digitando.
        </p>
      )}
    </>
  )
}

/**
 * Whose card it is: people with its phone or a name like it, whoever a
 * search finds, or the card's person registered now. Nobody is chosen for
 * her: the debt would land on the wrong account.
 *
 * @example <CardOwnerField person={card.customer} owner={owner} canRegister problem={null} disabled={false} onChange={setOwner} />
 */
export function CardOwnerField(props: Props) {
  const id = useId()
  const [search, setSearch] = useState("")
  const shared = { ...props, labelledBy: id }
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 outline-none"
      {...(props.problem !== null && { "data-problem": true, tabIndex: -1 })}
    >
      <h2 id={id} className="text-lg font-medium">
        De quem é a dívida
      </h2>
      {props.problem && <FieldError>{props.problem}</FieldError>}
      {!props.disabled && <CustomerSearchBox initial="" onSearch={setSearch} />}
      {search === "" ? (
        <Suggested {...shared} />
      ) : (
        <Found {...shared} search={search} />
      )}
    </section>
  )
}

import { zodResolver } from "@hookform/resolvers/zod"
import { UserAdd01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useState } from "react"
import { useForm, type UseFormReturn } from "react-hook-form"

import { ListFailure } from "@/components/feedback/list-states"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import type { Customer, CustomerRef } from "@/types/api"

import {
  customerInputSchema,
  useCreateCustomer,
  type CustomerInput,
} from "../api/create-customer"
import { useCustomers } from "../api/get-customers"
import { phoneTaken, salesErrorMessage } from "../utils/describe-sales-error"
import { formatPhone, phoneDigits } from "../utils/phone"
import { CustomerFields, showCustomerError } from "./customer-fields"
import { CustomerSearchBox } from "./customer-search-box"

type Pick = (customer: CustomerRef) => void

/** What the search had becomes the new customer's phone or name. */
function prefilled(search: string): CustomerInput {
  if (phoneDigits(search)) return { name: "", phone: search }
  return { name: search, phone: "" }
}

/**
 * "Cliente da venda": search her customers by name or phone and pick one,
 * or register a new one without leaving the sale. One overlay whose
 * content swaps between the search and the form (overlays never stack); a
 * phone another customer has leads back to the search, by that phone.
 *
 * @example <CustomerPickerOverlay {...overlay} onPick={(c) => change((d) => ({ ...d, customer: c }))} />
 */
export function CustomerPickerOverlay({
  onPick,
  ...overlay
}: OverlayTaskProps & { onPick: Pick }) {
  const formId = useId()
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState("")
  // A new search box (fresh text) when the search is set from outside.
  const [searchBox, setSearchBox] = useState(0)
  const [taken, setTaken] = useState<string | null>(null)
  const form = useForm<CustomerInput>({
    resolver: zodResolver(customerInputSchema),
    mode: "onTouched",
    defaultValues: { name: "", phone: "" },
  })
  const pick = (customer: CustomerRef) => {
    onPick({ id: customer.id, name: customer.name })
    overlay.onOpenChange(false)
  }
  const create = useCreateCustomer({ mutationConfig: { onSuccess: pick } })
  const startCreating = () => {
    form.reset(prefilled(search))
    setTaken(null)
    setCreating(true)
  }
  const searchBy = (text: string) => {
    setSearch(text)
    setSearchBox((n) => n + 1)
    setCreating(false)
  }
  const submit = (values: CustomerInput) =>
    create.mutate(
      { name: values.name, phone: phoneDigits(values.phone) ?? null },
      {
        onError: (error) => {
          setTaken(phoneTaken(error))
          showCustomerError(form, error)
        },
      }
    )
  return (
    <ResponsiveOverlay
      {...overlay}
      title={creating ? "Cadastrar cliente" : "Cliente da venda"}
      footer={
        creating && (
          <PendingButton
            form={formId}
            pending={create.isPending}
            label="Cadastrar e escolher"
            pendingLabel="Cadastrando"
          />
        )
      }
    >
      {creating ? (
        <form
          id={formId}
          noValidate
          onSubmit={(event) => void form.handleSubmit(submit)(event)}
          className="flex flex-col gap-6 pb-4"
        >
          <NewCustomerForm
            form={form}
            taken={taken}
            onSearchBy={searchBy}
            onBack={() => setCreating(false)}
          />
        </form>
      ) : (
        <div className="flex flex-col gap-4 pb-4">
          <CustomerSearchBox
            key={searchBox}
            initial={search}
            onSearch={setSearch}
          />
          <CustomerResults search={search} onPick={pick} />
          <Button variant="outline" size="lg" onClick={startCreating}>
            <HugeiconsIcon
              icon={UserAdd01Icon}
              data-icon="inline-start"
              aria-hidden
            />
            Cadastrar cliente
          </Button>
        </div>
      )}
    </ResponsiveOverlay>
  )
}

function NewCustomerForm(props: {
  form: UseFormReturn<CustomerInput>
  taken: string | null
  onSearchBy: (text: string) => void
  onBack: () => void
}) {
  const { taken } = props
  return (
    <>
      <CustomerFields
        form={props.form}
        phoneAction={
          taken && (
            <Button variant="link" onClick={() => props.onSearchBy(taken)}>
              Buscar pelo telefone
            </Button>
          )
        }
      />
      <Button variant="ghost" size="lg" onClick={props.onBack}>
        Voltar para a busca
      </Button>
    </>
  )
}

function CustomerResults(props: { search: string; onPick: Pick }) {
  const customers = useCustomers({ search: props.search, archived: false })
  if (customers.isPending)
    return <Skeleton className="h-14 w-full motion-reduce:animate-none" />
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
      <p className="text-base text-muted-foreground">
        {props.search
          ? `Nenhum cliente com “${props.search}”.`
          : "Nenhum cliente cadastrado ainda."}
      </p>
    )
  return (
    <ul
      aria-label="Clientes encontrados"
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {items.map((customer) => (
        <li key={customer.id} className="border-b last:border-b-0">
          <CustomerChoice customer={customer} onPick={props.onPick} />
        </li>
      ))}
    </ul>
  )
}

function CustomerChoice(props: { customer: Customer; onPick: Pick }) {
  const { customer } = props
  return (
    <button
      type="button"
      onClick={() => props.onPick(customer)}
      className="flex min-h-14 w-full flex-col items-start gap-0.5 px-4 py-3 text-left transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"
    >
      <span className="text-base font-medium">{customer.name}</span>
      {customer.phone && (
        <span className="text-sm text-muted-foreground tabular-nums">
          {formatPhone(customer.phone)}
        </span>
      )}
    </button>
  )
}

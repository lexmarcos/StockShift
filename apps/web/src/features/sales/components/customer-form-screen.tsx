import { zodResolver } from "@hookform/resolvers/zod"
import { useId } from "react"
import { useForm } from "react-hook-form"
import { useNavigate } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import { paths } from "@/config/paths"
import { useShowToast } from "@/lib/toasts"
import type { Customer, UpdateCustomerRequest } from "@/types/api"

import {
  customerInputSchema,
  useCreateCustomer,
  type CustomerInput,
} from "../api/create-customer"
import { useCustomer } from "../api/get-customer"
import { useUpdateCustomer } from "../api/update-customer"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { formatPhone, phoneDigits } from "../utils/phone"
import { CustomerFields, showCustomerError } from "./customer-fields"

const CUSTOMERS = { to: paths.sales.customers.getHref(), label: "Clientes" }

/**
 * What an edit changes: only the fields she changed (PATCH: absent =
 * kept); a phone erased is sent blank, which removes it.
 *
 * @example customerChanges(customer, { name: "Maria José", phone: "(84) 99876-5432" }) // { name: "Maria José" }
 */
export function customerChanges(
  customer: Customer,
  values: CustomerInput
): UpdateCustomerRequest {
  const changes: UpdateCustomerRequest = {}
  const name = values.name.trim()
  if (name !== customer.name) changes.name = name
  const phone = phoneDigits(values.phone) ?? null
  if (phone !== (customer.phone ?? null)) changes.phone = phone ?? ""
  return changes
}

/** `onSaved` runs before the customer's page opens. */
function useCustomerSave(onSaved: () => void) {
  const navigate = useNavigate()
  const notify = useShowToast()
  const done = (saved: Customer, title: string) => {
    onSaved()
    notify({ tone: "success", title })
    void navigate(paths.sales.customer.getHref(saved.id), { replace: true })
  }
  const create = useCreateCustomer({
    mutationConfig: { onSuccess: (c) => done(c, "Cliente cadastrado") },
  })
  const update = useUpdateCustomer({
    mutationConfig: { onSuccess: (c) => done(c, "Cliente salvo") },
  })
  return { create, update, pending: create.isPending || update.isPending }
}

function CustomerForm({ customer }: { customer: Customer | null }) {
  const formId = useId()
  const navigate = useNavigate()
  const form = useForm<CustomerInput>({
    resolver: zodResolver(customerInputSchema),
    mode: "onTouched",
    defaultValues: {
      name: customer?.name ?? "",
      phone: customer?.phone ? formatPhone(customer.phone) : "",
    },
  })
  const { allowLeaving, confirmation } = useUnsavedChanges(
    form.formState.isDirty
  )
  const save = useCustomerSave(allowLeaving)
  const onError = (error: unknown) => showCustomerError(form, error)
  const submit = (values: CustomerInput) => {
    if (customer === null)
      return save.create.mutate(
        { name: values.name, phone: phoneDigits(values.phone) ?? null },
        { onError }
      )
    const changes = customerChanges(customer, values)
    if (Object.keys(changes).length === 0) {
      allowLeaving()
      return void navigate(paths.sales.customer.getHref(customer.id))
    }
    save.update.mutate({ customerId: customer.id, ...changes }, { onError })
  }
  return (
    <Page
      title={customer ? "Editar cliente" : "Novo cliente"}
      back={
        customer
          ? {
              to: paths.sales.customer.getHref(customer.id),
              label: customer.name,
            }
          : CUSTOMERS
      }
      primaryAction={
        <PendingButton
          form={formId}
          pending={save.pending}
          label={customer ? "Salvar cliente" : "Cadastrar cliente"}
          pendingLabel={customer ? "Salvando cliente" : "Cadastrando cliente"}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
      >
        <CustomerFields form={form} />
      </form>
      {confirmation}
    </Page>
  )
}

/**
 * "Novo cliente": name and phone (optional, any Brazilian format).
 *
 * @example <NewCustomerScreen />
 */
export function NewCustomerScreen() {
  return <CustomerForm customer={null} />
}

/**
 * "Editar cliente": sends only what changed; erasing the phone removes it.
 *
 * @example <EditCustomerScreen customerId="c-1" />
 */
export function EditCustomerScreen({ customerId }: { customerId: string }) {
  return (
    <QueryPage
      query={useCustomer(customerId)}
      title="Editar cliente"
      back={CUSTOMERS}
      describe={salesErrorMessage}
    >
      {(customer) => <CustomerForm customer={customer} />}
    </QueryPage>
  )
}

import type { ReactNode } from "react"
import type { UseFormReturn } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { Input } from "@/components/ui/input"

import type { CustomerInput } from "../api/create-customer"
import {
  customerErrorField,
  phoneTaken,
  salesErrorMessage,
} from "../utils/describe-sales-error"

/**
 * Puts a failed save where it belongs: a name or phone the API refused (a
 * phone another customer has included) on its field, anything else above
 * the button.
 *
 * @example create.mutate(values, { onError: (e) => showCustomerError(form, e) })
 */
export function showCustomerError(
  form: UseFormReturn<CustomerInput>,
  error: unknown
): void {
  const field = customerErrorField(error)
  const message = salesErrorMessage(error)
  // "taken": a phone another customer has, which `phoneAction` can resolve.
  const type = phoneTaken(error) === null ? "server" : "taken"
  form.setError(
    field ?? "root",
    { type, message },
    { shouldFocus: field !== null }
  )
}

/**
 * The customer's name and phone, wired to `form` (new or edit). The phone
 * is optional (the API keeps its digits).
 *
 * @example <form id={formId} onSubmit={…}><CustomerFields form={form} /></form>
 */
export function CustomerFields(props: {
  form: UseFormReturn<CustomerInput>
  /** Under the phone's error (e.g. "Buscar pelo telefone"). */
  phoneAction?: ReactNode
}) {
  const { form } = props
  const rootError = form.formState.errors.root?.message
  return (
    <div className="flex flex-col gap-6">
      <FormField control={form.control} name="name" label="Nome">
        {(field) => (
          <Input autoComplete="off" autoCapitalize="words" {...field} />
        )}
      </FormField>
      <FormField
        control={form.control}
        name="phone"
        label="Telefone (opcional)"
        description="Com DDD, como (84) 99876-5432."
        errorActions={props.phoneAction ? { taken: props.phoneAction } : {}}
      >
        {(field) => (
          <Input type="tel" inputMode="tel" autoComplete="off" {...field} />
        )}
      </FormField>
      {rootError && <ErrorAlert message={rootError} />}
    </div>
  )
}

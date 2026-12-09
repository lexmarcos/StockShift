import { zodResolver } from "@hookform/resolvers/zod"
import { useId } from "react"
import { useForm, type UseFormReturn } from "react-hook-form"
import { z } from "zod"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Input } from "@/components/ui/input"

import { catalogNameSchema } from "../api/get-brands"
import {
  describeCatalogError,
  type CatalogAction,
} from "../utils/describe-catalog-error"

const nameFormSchema = z.object({ name: catalogNameSchema })
export type NameFormValues = z.infer<typeof nameFormSchema>

type NameFormOverlayProps = OverlayTaskProps & {
  title: string
  description?: string
  submitLabel: string
  pendingLabel: string
  defaultName?: string
  pending: boolean
  /** The action whose 409/422 the form shows (`save-brand`, `save-category`). */
  action: CatalogAction
  onSubmit: (values: NameFormValues, onError: (error: unknown) => void) => void
}

/**
 * Puts a failed save where it belongs: the name field (duplicate, invalid)
 * or above the button.
 */
function showNameError(
  form: UseFormReturn<NameFormValues>,
  error: unknown,
  action: CatalogAction
): void {
  const placement = describeCatalogError(error, action)
  if (placement.at === "field" && placement.field === "name") {
    form.setError("name", { message: placement.message }, { shouldFocus: true })
    return
  }
  form.setError("root", { message: placement.message })
}

/**
 * One name to type: new or renamed brand, category or subcategory.
 *
 * @example <NameFormOverlay {...overlay} title="Nova marca" submitLabel="Criar marca" … />
 */
export function NameFormOverlay({
  title,
  description,
  submitLabel,
  pendingLabel,
  defaultName = "",
  pending,
  action,
  onSubmit,
  ...overlay
}: NameFormOverlayProps) {
  const formId = useId()
  const form = useForm<NameFormValues>({
    resolver: zodResolver(nameFormSchema),
    mode: "onTouched",
    defaultValues: { name: defaultName },
  })
  const submit = (values: NameFormValues) =>
    onSubmit(values, (error) => showNameError(form, error, action))
  const rootError = form.formState.errors.root?.message
  return (
    <ResponsiveOverlay
      {...overlay}
      title={title}
      description={description}
      footer={
        <PendingButton
          form={formId}
          pending={pending}
          label={submitLabel}
          pendingLabel={pendingLabel}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
        className="flex flex-col gap-6 pb-4"
      >
        <FormField control={form.control} name="name" label="Nome">
          {(field) => <Input autoComplete="off" {...field} />}
        </FormField>
        {rootError && <ErrorAlert message={rootError} />}
      </form>
    </ResponsiveOverlay>
  )
}

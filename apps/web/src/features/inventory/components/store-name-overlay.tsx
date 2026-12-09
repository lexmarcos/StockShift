import { zodResolver } from "@hookform/resolvers/zod"
import { useId } from "react"
import { useForm } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Input } from "@/components/ui/input"
import { ApiError } from "@/lib/api-client"
import { useShowToast } from "@/lib/toasts"
import type { Store } from "@/types/api"

import {
  storeNameInputSchema,
  useCreateStore,
  type StoreNameInput,
} from "../api/create-store"
import { useRenameStore } from "../api/rename-store"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"

/**
 * "Nova loja" or "Renomear loja": one name. A duplicate (the API compares
 * ignoring case) lands on the field.
 *
 * @example <StoreNameOverlay {...overlay} store={null} />
 */
export function StoreNameOverlay({
  store,
  ...overlay
}: OverlayTaskProps & { store: Store | null }) {
  const formId = useId()
  const notify = useShowToast()
  const form = useForm<StoreNameInput>({
    resolver: zodResolver(storeNameInputSchema),
    mode: "onTouched",
    defaultValues: { name: store?.name ?? "" },
  })
  const done = (title: string) => {
    notify({ tone: "success", title })
    overlay.onOpenChange(false)
  }
  const create = useCreateStore({
    mutationConfig: { onSuccess: (s) => done(`Loja ${s.name} criada`) },
  })
  const rename = useRenameStore({
    mutationConfig: { onSuccess: (s) => done(`Loja renomeada para ${s.name}`) },
  })
  const showError = (error: unknown) => {
    const message = inventoryErrorMessage(error)
    const onField =
      error instanceof ApiError &&
      (error.status === 409 || error.status === 422)
    form.setError(
      onField ? "name" : "root",
      { message },
      { shouldFocus: onField }
    )
  }
  const submit = (values: StoreNameInput) => {
    if (store === null) return create.mutate(values, { onError: showError })
    if (values.name === store.name) return overlay.onOpenChange(false)
    rename.mutate({ ...values, storeId: store.id }, { onError: showError })
  }
  const rootError = form.formState.errors.root?.message
  return (
    <ResponsiveOverlay
      {...overlay}
      title={store ? "Renomear loja" : "Nova loja"}
      footer={
        <PendingButton
          form={formId}
          pending={create.isPending || rename.isPending}
          label={store ? "Salvar nome" : "Criar loja"}
          pendingLabel={store ? "Salvando nome" : "Criando loja"}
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

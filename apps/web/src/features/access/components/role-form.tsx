import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, type UseFormReturn } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ChoiceList } from "@/components/form/choice-list"
import { FormField } from "@/components/form/form-field"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import type { RoleView } from "@/types/api"

import { roleInputSchema, type RoleInput } from "../api/create-role"
import { usePermissions } from "../api/get-permissions"
import { accessErrorMessage } from "../utils/describe-access-error"
import { permissionLabel } from "../utils/permission-labels"

/** @example const form = useRoleForm(role) // role = undefined for a new one */
export function useRoleForm(role?: RoleView) {
  return useForm<RoleInput>({
    resolver: zodResolver(roleInputSchema),
    mode: "onTouched",
    defaultValues: {
      name: role?.name ?? "",
      permissions: role?.permissions ?? [],
    },
  })
}

function PermissionsField({ form }: { form: UseFormReturn<RoleInput> }) {
  const catalog = usePermissions()
  if (catalog.isPending) {
    return (
      <output className="flex flex-col gap-3">
        <span className="sr-only">Carregando permissões</span>
        <Skeleton className="h-5 w-48 motion-reduce:animate-none" />
        <Skeleton className="h-5 w-40 motion-reduce:animate-none" />
      </output>
    )
  }
  if (catalog.isError)
    return <ErrorAlert message={accessErrorMessage(catalog.error)} />
  const choices = catalog.data.map((code) => ({
    value: code,
    label: permissionLabel(code),
  }))
  return (
    <Controller
      control={form.control}
      name="permissions"
      render={({ field }) => (
        <ChoiceList
          legend="Permissões"
          choices={choices}
          value={field.value}
          onChange={field.onChange}
        />
      )}
    />
  )
}

/**
 * Name and permissions of a role, submitted by the overlay's footer button.
 *
 * @example <RoleForm id="role-form" form={form} onSubmit={save} />
 */
export function RoleForm({
  id,
  form,
  onSubmit,
}: {
  id: string
  form: UseFormReturn<RoleInput>
  onSubmit: (values: RoleInput) => void
}) {
  const rootError = form.formState.errors.root?.message
  return (
    <form
      id={id}
      noValidate
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-6 pb-4"
    >
      <FieldGroup>
        <FormField control={form.control} name="name" label="Nome">
          {(field) => <Input autoComplete="off" {...field} />}
        </FormField>
        <PermissionsField form={form} />
      </FieldGroup>
      {rootError && <ErrorAlert message={rootError} />}
    </form>
  )
}

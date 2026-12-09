import { zodResolver } from "@hookform/resolvers/zod"
import {
  Controller,
  useForm,
  type Control,
  type FieldValues,
  type Path,
  type UseFormReturn,
} from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ChoiceList } from "@/components/form/choice-list"
import { FormField } from "@/components/form/form-field"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { RoleView, UserView } from "@/types/api"

import { createUserInputSchema, type CreateUserInput } from "../api/create-user"
import { updateUserInputSchema, type UpdateUserInput } from "../api/update-user"
import { ACCESS_MESSAGES } from "../utils/describe-access-error"
import { roleChoices } from "../utils/role-choices"

type RolesFieldProps<T extends FieldValues> = {
  control: Control<T>
  name: Path<T>
  roles: readonly RoleView[]
  /** Why the roles can't be changed here (your own account). */
  lockedReason?: string
}

function RolesField<T extends FieldValues>(props: RolesFieldProps<T>) {
  return (
    <Controller
      control={props.control}
      name={props.name}
      render={({ field }) => (
        <ChoiceList
          legend="Papéis"
          hint={props.lockedReason}
          choices={roleChoices(props.roles)}
          value={field.value}
          onChange={field.onChange}
          disabled={props.lockedReason !== undefined}
        />
      )}
    />
  )
}

/** The form's own hook, so the overlay can place API errors on it. */
export function useCreateUserForm() {
  return useForm<CreateUserInput>({
    resolver: zodResolver(createUserInputSchema),
    mode: "onTouched",
    defaultValues: { email: "", display_name: "", role_ids: [] },
  })
}

type FormProps<T extends FieldValues> = {
  id: string
  form: UseFormReturn<T>
  roles: readonly RoleView[]
  onSubmit: (values: T) => void
}

/**
 * E-mail, name and roles of a new user. Submitted by the overlay's footer
 * button (`form={id}`).
 *
 * @example <CreateUserForm id="new-user" form={form} roles={roles} onSubmit={create} />
 */
export function CreateUserForm({
  id,
  form,
  roles,
  onSubmit,
}: FormProps<CreateUserInput>) {
  const rootError = form.formState.errors.root?.message
  return (
    <form
      id={id}
      noValidate
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-6 pb-4"
    >
      <FieldGroup>
        <FormField control={form.control} name="email" label="E-mail">
          {(field) => (
            <Input
              type="email"
              inputMode="email"
              autoComplete="off"
              {...field}
            />
          )}
        </FormField>
        <FormField control={form.control} name="display_name" label="Nome">
          {(field) => <Input autoComplete="off" {...field} />}
        </FormField>
        <RolesField control={form.control} name="role_ids" roles={roles} />
      </FieldGroup>
      {rootError && <ErrorAlert message={rootError} />}
    </form>
  )
}

/** @example const form = useEditUserForm(user) */
export function useEditUserForm(user: UserView) {
  return useForm<UpdateUserInput>({
    resolver: zodResolver(updateUserInputSchema),
    mode: "onTouched",
    defaultValues: {
      display_name: user.display_name,
      role_ids: user.roles.map((role) => role.id),
    },
  })
}

/**
 * Name and roles of an existing user. On your own account the roles are
 * shown but locked, with the reason (the API refuses the change).
 *
 * @example <EditUserForm id="edit-user" form={form} roles={roles} isSelf={false} onSubmit={save} />
 */
export function EditUserForm({
  id,
  form,
  roles,
  isSelf,
  onSubmit,
}: FormProps<UpdateUserInput> & { isSelf: boolean }) {
  const rootError = form.formState.errors.root?.message
  return (
    <form
      id={id}
      noValidate
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-6 pb-4"
    >
      <FieldGroup>
        <FormField control={form.control} name="display_name" label="Nome">
          {(field) => <Input autoComplete="off" {...field} />}
        </FormField>
        <RolesField
          control={form.control}
          name="role_ids"
          roles={roles}
          lockedReason={isSelf ? ACCESS_MESSAGES.selfRoles : undefined}
        />
      </FieldGroup>
      {rootError && <ErrorAlert message={rootError} />}
    </form>
  )
}

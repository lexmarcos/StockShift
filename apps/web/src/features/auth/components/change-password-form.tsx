import { zodResolver } from "@hookform/resolvers/zod"
import type { ReactNode } from "react"
import { useForm, type UseFormReturn } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { FieldGroup } from "@/components/ui/field"
import { PASSWORD_RULE_HINT } from "@/lib/auth"

import {
  changePasswordInputSchema,
  useChangePassword,
  type ChangePasswordInput,
} from "../api/change-password"
import { describePasswordError } from "../utils/describe-password-error"
import { PasswordInput } from "./password-input"
import { SubmitButton } from "./submit-button"

type ChangePasswordFormProps = {
  /** Runs once the API accepted the change and the user was reloaded. */
  onChanged: () => void
  /** The way out under the main button: "Cancelar", or "Sair" when forced. */
  secondaryAction: ReactNode
}

/** Puts a failed change where it belongs: at a field, or above the button. */
function showPasswordError(
  form: UseFormReturn<ChangePasswordInput>,
  error: unknown
) {
  const placement = describePasswordError(error)
  if (placement.at === "field") {
    form.setError(
      placement.field,
      { message: placement.message },
      { shouldFocus: true }
    )
    return
  }
  form.setError("root", { message: placement.message })
}

/**
 * Current and new password. On success the caller decides where to go.
 *
 * @example <ChangePasswordForm onChanged={() => navigate("/")} secondaryAction={<LogoutButton />} />
 */
export function ChangePasswordForm({
  onChanged,
  secondaryAction,
}: ChangePasswordFormProps) {
  const change = useChangePassword({ mutationConfig: { onSuccess: onChanged } })
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordInputSchema),
    mode: "onTouched",
    defaultValues: { current_password: "", new_password: "" },
  })
  const onSubmit = form.handleSubmit((values) =>
    change.mutate(values, {
      onError: (error) => showPasswordError(form, error),
    })
  )
  const rootError = form.formState.errors.root?.message

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-1 flex-col gap-10"
    >
      <FieldGroup>
        <FormField
          control={form.control}
          name="current_password"
          label="Senha atual"
        >
          {(field) => (
            <PasswordInput {...field} autoComplete="current-password" />
          )}
        </FormField>
        <FormField
          control={form.control}
          name="new_password"
          label="Nova senha"
          description={PASSWORD_RULE_HINT}
        >
          {(field) => <PasswordInput {...field} autoComplete="new-password" />}
        </FormField>
      </FieldGroup>
      <div className="mt-auto flex flex-col gap-4 md:mt-0">
        {rootError && <ErrorAlert message={rootError} />}
        <SubmitButton
          pending={change.isPending}
          label="Alterar senha"
          pendingLabel="Alterando senha"
        />
        {secondaryAction}
      </div>
    </form>
  )
}

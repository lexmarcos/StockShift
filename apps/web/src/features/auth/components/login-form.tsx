import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { loginInputSchema, useLogin, type LoginInput } from "@/lib/auth"

import { describeLoginError } from "../utils/describe-auth-error"
import { AuthSwitchLink } from "./auth-switch-link"
import { PasswordInput } from "./password-input"
import { SubmitButton } from "./submit-button"

type LoginFormProps = {
  /** Prefilled e-mail, e.g. coming from signup's "this e-mail has an account". */
  defaultEmail?: string
  signupHref: string
}

/**
 * E-mail + password. On success the session query updates and the route
 * guard moves on; this form only reports failures.
 *
 * @example <LoginForm signupHref={paths.auth.signup.getHref()} />
 */
export function LoginForm({ defaultEmail = "", signupHref }: LoginFormProps) {
  const login = useLogin()
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginInputSchema),
    mode: "onTouched",
    defaultValues: { email: defaultEmail, password: "" },
  })
  const onSubmit = form.handleSubmit((values) =>
    login.mutate(values, {
      onError: (error) => {
        form.setError("root", { message: describeLoginError(error).message })
      },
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
        <FormField control={form.control} name="email" label="E-mail">
          {(field) => (
            <Input
              {...field}
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </FormField>
        <FormField control={form.control} name="password" label="Senha">
          {(field) => (
            <PasswordInput {...field} autoComplete="current-password" />
          )}
        </FormField>
      </FieldGroup>
      <div className="mt-auto flex flex-col gap-4 md:mt-0">
        {rootError && <ErrorAlert message={rootError} />}
        <SubmitButton
          pending={login.isPending}
          label="Entrar"
          pendingLabel="Entrando"
        />
        <AuthSwitchLink
          question="Ainda não tem conta?"
          label="Criar conta"
          href={signupHref}
        />
      </div>
    </form>
  )
}

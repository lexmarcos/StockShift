import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, type UseFormReturn } from "react-hook-form"
import { Link } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { buttonVariants } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  PASSWORD_RULE_HINT,
  signupInputSchema,
  useSignup,
  type SignupInput,
} from "@/lib/auth"

import { describeSignupError } from "../utils/describe-auth-error"
import type { LoginPrefill } from "../utils/login-prefill"
import { AuthSwitchLink } from "./auth-switch-link"
import { PasswordInput } from "./password-input"
import { SubmitButton } from "./submit-button"

type SignupFormProps = { loginHref: string }

const EMAIL_TAKEN = "email-taken"

/** Puts a failed signup where it belongs: at a field, or above the button. */
function showSignupError(form: UseFormReturn<SignupInput>, error: unknown) {
  const placement = describeSignupError(error)
  if (placement.at === "email-taken") {
    form.setError(
      "email",
      { type: EMAIL_TAKEN, message: placement.message },
      { shouldFocus: true }
    )
    return
  }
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
 * Company, owner name, e-mail and password. Creates the company with this
 * person as its owner and logs them in.
 *
 * @example <SignupForm loginHref={paths.auth.login.getHref()} />
 */
export function SignupForm({ loginHref }: SignupFormProps) {
  const signup = useSignup()
  const form = useForm<SignupInput>({
    resolver: zodResolver(signupInputSchema),
    mode: "onTouched",
    defaultValues: {
      company_name: "",
      display_name: "",
      email: "",
      password: "",
    },
  })
  const onSubmit = form.handleSubmit((values) =>
    signup.mutate(values, { onError: (error) => showSignupError(form, error) })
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
          name="company_name"
          label="Nome da empresa"
        >
          {(field) => <Input {...field} autoComplete="organization" />}
        </FormField>
        <FormField control={form.control} name="display_name" label="Seu nome">
          {(field) => <Input {...field} autoComplete="name" />}
        </FormField>
        <FormField
          control={form.control}
          name="email"
          label="E-mail"
          errorActions={{
            [EMAIL_TAKEN]: (
              <Link
                to={loginHref}
                state={
                  { email: form.getValues("email") } satisfies LoginPrefill
                }
                className={buttonVariants({ variant: "link" })}
              >
                Entrar com este e-mail
              </Link>
            ),
          }}
        >
          {(field) => (
            <Input
              {...field}
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </FormField>
        <FormField
          control={form.control}
          name="password"
          label="Senha"
          description={PASSWORD_RULE_HINT}
        >
          {(field) => <PasswordInput {...field} autoComplete="new-password" />}
        </FormField>
      </FieldGroup>
      <div className="mt-auto flex flex-col gap-4 md:mt-0">
        {rootError && <ErrorAlert message={rootError} />}
        <SubmitButton
          pending={signup.isPending}
          label="Criar conta"
          pendingLabel="Criando conta"
        />
        <AuthSwitchLink
          question="Já tem conta?"
          label="Entrar"
          href={loginHref}
        />
      </div>
    </form>
  )
}

import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import { SessionNotKeptError, type SignupInput } from "@/lib/auth"

export type AuthField = keyof SignupInput

/** Where a failed auth call shows up on its form; `F` = the form's fields. */
export type AuthErrorPlacement<F extends string = AuthField> =
  | { at: "form"; message: string }
  | { at: "field"; field: F; message: string }
  /** Signup 409: shown at the email field with a link to log in. */
  | { at: "email-taken"; message: string }

const SESSION_NOT_KEPT =
  "Sua conta abriu, mas o navegador não guardou a sessão. Permita cookies para este site e tente de novo."

const FIELD_MESSAGES: Record<AuthField, string> = {
  email: "E-mail inválido. Use o formato nome@empresa.com.br.",
  password: "A senha precisa ter de 10 a 128 caracteres.",
  company_name:
    "Nome da empresa inválido. Use até 100 caracteres, em uma linha.",
  display_name: "Nome inválido. Use até 100 caracteres, em uma linha.",
}

// The API's 422 detail starts with the field it rejected ("email \"x\" is
// invalid…", "password has 3 characters…"; identity-domain + platform::auth).
const FIELD_PREFIXES: ReadonlyArray<readonly [string, AuthField]> = [
  ["company_name ", "company_name"],
  ["display_name ", "display_name"],
  ["email ", "email"],
  ["password ", "password"],
]

/**
 * The form field a 422 detail refers to, or null when it names none.
 *
 * @example fieldOfValidationDetail('email "x" is invalid: …') // "email"
 */
export function fieldOfValidationDetail(detail: string): AuthField | null {
  const match = FIELD_PREFIXES.find(([prefix]) => detail.startsWith(prefix))
  return match ? match[1] : null
}

function describeShared(error: unknown): AuthErrorPlacement {
  if (error instanceof SessionNotKeptError)
    return { at: "form", message: SESSION_NOT_KEPT }
  return { at: "form", message: apiErrorMessage(error) }
}

/**
 * Login failure → pt-BR message. 401 is one message for every cause, like
 * the API: it never says whether the email exists.
 *
 * @example describeLoginError(new ApiError(401, "…", null))
 */
export function describeLoginError(error: unknown): AuthErrorPlacement {
  if (error instanceof ApiError && error.status === 401) {
    return { at: "form", message: "E-mail ou senha incorretos." }
  }
  return describeShared(error)
}

/**
 * Signup failure → where and what to show.
 *
 * @example describeSignupError(new ApiError(409, "email already registered", null))
 */
export function describeSignupError(error: unknown): AuthErrorPlacement {
  if (!(error instanceof ApiError)) return describeShared(error)
  if (error.status === 409) {
    return { at: "email-taken", message: "Este e-mail já tem conta." }
  }
  if (error.status !== 422) return describeShared(error)
  const field = fieldOfValidationDetail(error.detail)
  if (field === null) {
    return {
      at: "form",
      message:
        "Alguns dados não foram aceitos. Confira os campos e tente de novo.",
    }
  }
  return { at: "field", field, message: FIELD_MESSAGES[field] }
}

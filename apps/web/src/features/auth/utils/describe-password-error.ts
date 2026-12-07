import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import {
  MAX_PASSWORD_CHARS,
  MIN_PASSWORD_CHARS,
  SESSION_ENDED_NOTICE,
} from "@/lib/auth"

import {
  SAME_PASSWORD_MESSAGE,
  type ChangePasswordInput,
} from "../api/change-password"
import type { AuthErrorPlacement } from "./describe-auth-error"

export type PasswordErrorPlacement = AuthErrorPlacement<
  keyof ChangePasswordInput
>

const WRONG_CURRENT = "Senha atual incorreta."
const NEW_OUTSIDE_POLICY = `A nova senha precisa ter de ${MIN_PASSWORD_CHARS} a ${MAX_PASSWORD_CHARS} caracteres.`
const CHANGED_ELSEWHERE =
  "Sua senha acabou de ser alterada em outro lugar. Recarregue a página e tente de novo."
const REJECTED =
  "Alguns dados não foram aceitos. Confira os campos e tente de novo."

// The API's 422 details (identity change_password.rs): "current_password is
// incorrect", "new_password must differ from current_password" and
// "new_password: <policy>". Matched by their fixed start, never shown.
function describeRejected(detail: string): PasswordErrorPlacement {
  if (detail.startsWith("current_password ")) {
    return { at: "field", field: "current_password", message: WRONG_CURRENT }
  }
  if (detail.startsWith("new_password must differ")) {
    return {
      at: "field",
      field: "new_password",
      message: SAME_PASSWORD_MESSAGE,
    }
  }
  if (detail.startsWith("new_password")) {
    return { at: "field", field: "new_password", message: NEW_OUTSIDE_POLICY }
  }
  return { at: "form", message: REJECTED }
}

/**
 * Password change failure → where and what to show, in pt-BR. 429/503/offline
 * use the shared copy; a 401 has already been handled globally (the screen
 * is on its way to login), the message only covers the moment before.
 *
 * @example describePasswordError(new ApiError(422, "current_password is incorrect", null))
 */
export function describePasswordError(error: unknown): PasswordErrorPlacement {
  if (!(error instanceof ApiError)) {
    return { at: "form", message: apiErrorMessage(error) }
  }
  if (error.status === 422) return describeRejected(error.detail)
  if (error.status === 409) return { at: "form", message: CHANGED_ELSEWHERE }
  if (error.status === 401)
    return { at: "form", message: SESSION_ENDED_NOTICE.title }
  return { at: "form", message: apiErrorMessage(error) }
}

import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"

// pt-BR copy for failures any screen can hit. Feature code maps its own
// statuses first (401 on login, 409 on signup) and falls back to this.

const BUSY = "Servidor ocupado. Tente de novo em instantes."
const OFFLINE =
  "Sem conexão com o servidor. Confira a internet e tente de novo."
const BROKEN = "O servidor não conseguiu responder. Tente de novo em instantes."

/**
 * "Tente de novo em N minutos" from a Retry-After in seconds, rounded up.
 *
 * @example tooManyAttemptsMessage(900) // "Muitas tentativas. Tente de novo em 15 minutos."
 */
export function tooManyAttemptsMessage(
  retryAfterSeconds: number | null
): string {
  if (retryAfterSeconds === null) {
    return "Muitas tentativas. Tente de novo mais tarde."
  }
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60))
  const unit = minutes === 1 ? "minuto" : "minutos"
  return `Muitas tentativas. Tente de novo em ${minutes} ${unit}.`
}

/**
 * A pt-BR sentence for an error thrown by the api-client (or anything else).
 * Never shows the API's English `detail`.
 *
 * @example apiErrorMessage(new NetworkError("/auth/me", cause))
 */
export function apiErrorMessage(error: unknown): string {
  if (error instanceof NetworkError) return OFFLINE
  if (!(error instanceof ApiError)) return BROKEN
  if (error.status === 429)
    return tooManyAttemptsMessage(error.retryAfterSeconds)
  if (error.status === 503) return BUSY
  return BROKEN
}

/**
 * Whether a failed write may still have been recorded: no answer, a server
 * error, or an answer we couldn't read. Then a retry must reuse the
 * idempotency key; a 4xx recorded nothing.
 *
 * @example outcomeUnknown(new NetworkError("/sales", cause)) // true
 */
export function outcomeUnknown(error: unknown): boolean {
  if (error instanceof NetworkError) return true
  if (error instanceof UnexpectedResponseError) return true
  return error instanceof ApiError && error.status >= 500
}

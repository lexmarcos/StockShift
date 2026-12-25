import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

/**
 * The pt-BR message for a report that didn't load. A 404 is the store: her
 * membership ended, or it was removed, while the page was open.
 *
 * @example reportErrorMessage(new ApiError(404, "store s-1 not found", null))
 */
export function reportErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404)
    return "Você não acessa mais esta loja. Escolha outra loja e tente de novo."
  return apiErrorMessage(error)
}

import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

/**
 * A failed read or change of the company's settings, in pt-BR. A 403 means
 * the permission was taken away while the page was open.
 *
 * @example settingsErrorMessage(new ApiError(403, "missing permission: settings.manage", null))
 */
export function settingsErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return "Você não pode mais alterar as configurações da empresa. Peça a quem administra a empresa."
  }
  if (error instanceof ApiError && error.status === 422) {
    return "Esse formato de etiqueta não existe. Recarregue a página e escolha de novo."
  }
  return apiErrorMessage(error)
}

import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

// pt-BR for the inventory API's failures. RECONCILE AT MERGE: the English
// details matched here are the contract's words ("already sold", "in another
// store", "already written off") in the shape `FakeInventoryApi` answers;
// once the API exists, quote its real details in the tests and keep the
// fragments in sync with its error module.

/** Why a unit can't leave in a write-off (contract: 409 naming the code and why). */
export type UnitConflictReason =
  | "sold"
  | "other-store"
  | "written-off"
  | "in-transit"

export type UnitConflict = { code: string; reason: UnitConflictReason }

const CONFLICT_FRAGMENTS: ReadonlyArray<[string, UnitConflictReason]> = [
  ["already sold", "sold"],
  ["in another store", "other-store"],
  ["already written off", "written-off"],
  ["in transit", "in-transit"],
]

const CONFLICT_WORDS: Record<UnitConflictReason, string> = {
  sold: "já vendida",
  "other-store": "está em outra loja",
  "written-off": "já baixada",
  "in-transit": "em transferência",
}

/**
 * The unit and the reason in a write-off's 409, or null when it's another
 * error.
 *
 * @example unitConflict(new ApiError(409, "unit 7K3QX9A is already sold", null)) // { code: "7K3QX9A", reason: "sold" }
 */
export function unitConflict(error: unknown): UnitConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const code = /\bunit ([2-9A-HJKMNP-Z]{7})\b/.exec(error.detail)?.[1]
  const match = CONFLICT_FRAGMENTS.find(([fragment]) =>
    error.detail.includes(fragment)
  )
  if (!code || !match) return null
  return { code, reason: match[1] }
}

/** "já vendida", "está em outra loja"… for a unit in a list. */
export function unitConflictWords(reason: UnitConflictReason): string {
  return CONFLICT_WORDS[reason]
}

const NOT_FOUND =
  "Não encontrado. Pode ter sido removido, ou é de uma loja que você não acessa."

/**
 * A pt-BR sentence for a failed inventory read or write. 404 never says
 * whether the thing exists in a store she can't see (the API answers 404
 * for both on purpose).
 *
 * @example inventoryErrorMessage(new ApiError(404, "unit 7K3QX9A not found", null)) // "Não encontrado. …"
 */
export function inventoryErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return apiErrorMessage(error)
  const conflict = unitConflict(error)
  if (conflict)
    return `A unidade ${conflict.code} não pode sair (${unitConflictWords(conflict.reason)}). Tire-a da lista e tente de novo.`
  if (error.status === 404) return NOT_FOUND
  if (error.status === 403)
    return "Você não tem permissão para isso. Peça a quem administra a conta."
  if (error.status === 422 && error.detail.includes("check character"))
    return "Código de etiqueta inválido: algum caractere está errado. Confira e digite de novo."
  if (error.status === 422 && error.detail.includes("note"))
    return "Escreva o motivo da baixa em Observação."
  if (error.status === 409 && error.detail.includes("units in stock"))
    return "Esta loja ainda tem unidades em estoque. Dê baixa nelas antes de arquivar."
  if (error.status === 409 && error.detail.includes("already exists"))
    return "Já existe uma loja com esse nome."
  if (error.status === 409 && error.detail.includes("archived"))
    return "Esta loja está arquivada. Reative-a para dar entrada ou baixa."
  return apiErrorMessage(error)
}

/**
 * Whether a failed write may still have been recorded: no answer, a server
 * error, or an answer we couldn't read. Then a retry must reuse the
 * idempotency key; a 4xx recorded nothing.
 *
 * @example outcomeUnknown(new NetworkError("/stock/entries", cause)) // true
 */
export function outcomeUnknown(error: unknown): boolean {
  if (error instanceof NetworkError) return true
  if (error instanceof UnexpectedResponseError) return true
  return error instanceof ApiError && error.status >= 500
}

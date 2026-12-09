import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

// pt-BR for the inventory API's failures, picked by the English detail.
// Keep the fragments in sync with apps/api: `crates/inventory/module/src/
// app/error.rs` and `write_offs.rs`, `domain/src/status.rs` (why a unit
// can't leave), `domain/src/lib.rs`, catalog `text.rs` (names and notes),
// and the RAISEs of migration 0014. The tests quote those details.

/**
 * Why a unit can't leave in a write-off: a 409 "unit X can't be written
 * off: why", or a 404 "unit X not found" (unknown, or in a store she can't
 * access: the API doesn't say which).
 */
export type UnitConflictReason =
  | "sold"
  | "other-store"
  | "written-off"
  | "in-transit"
  | "missing"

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
  missing: "não encontrada",
}

/**
 * The unit and the reason a write-off refused it, or null when it's
 * another error.
 *
 * @example unitConflict(new ApiError(409, "unit 7K3QX9M can't be written off: already sold", null)) // { code: "7K3QX9M", reason: "sold" }
 */
export function unitConflict(error: unknown): UnitConflict | null {
  if (!(error instanceof ApiError)) return null
  const code = /^unit ([2-9A-HJKMNP-Z]{7})\b/.exec(error.detail)?.[1]
  if (!code) return null
  if (error.status === 404 && error.detail.endsWith(" not found"))
    return { code, reason: "missing" }
  if (error.status !== 409) return null
  const match = CONFLICT_FRAGMENTS.find(([fragment]) =>
    error.detail.includes(`can't be written off: ${fragment}`)
  )
  return match ? { code, reason: match[1] } : null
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
 * @example inventoryErrorMessage(new ApiError(404, "store 0190… not found", null)) // "Não encontrado. …"
 */
export function inventoryErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return apiErrorMessage(error)
  const conflict = unitConflict(error)
  if (conflict)
    return `A unidade ${conflict.code} não pode sair (${unitConflictWords(conflict.reason)}).`
  if (error.status === 404) return NOT_FOUND
  if (error.status === 403)
    return "Você não tem permissão para isso. Peça a quem administra a conta."
  const known =
    error.status === 409
      ? conflictMessage(error.detail)
      : error.status === 422
        ? invalidMessage(error.detail)
        : null
  return known ?? apiErrorMessage(error)
}

function conflictMessage(detail: string): string | null {
  if (detail.includes("still has units in stock"))
    return "Esta loja ainda tem unidades em estoque. Só dá para arquivar uma loja vazia."
  if (detail.startsWith("a store with this name already exists"))
    return "Já existe uma loja com esse nome."
  if (detail.includes("is archived; unarchive it"))
    return "Esta loja está arquivada. Reative-a para dar entrada ou baixa."
  return null
}

function invalidMessage(detail: string): string | null {
  if (detail.includes("has a wrong check character"))
    return "Código de etiqueta inválido: algum caractere está errado. Confira e digite de novo."
  if (detail.startsWith('reason "other" needs a note'))
    return "Escreva o que aconteceu em Observação."
  if (detail.startsWith("note ") && detail.includes("longer than 500"))
    return "A observação passa de 500 caracteres. Encurte o texto."
  if (detail.startsWith("name ") && detail.includes("longer than 60"))
    return "O nome passa de 60 caracteres. Encurte o nome."
  return null
}

/** A write-off with no answer: it may have happened; the retry is safe. */
export const UNCERTAIN_WRITE_OFF =
  "Não deu para confirmar se a baixa foi registrada. Toque em “Dar baixa” de novo: se ela já foi registrada, não se repete."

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

import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import { keyUsed } from "@/lib/sent-request"
import { reservedUntil, reservedWords } from "@/utils/reserved-unit"

// pt-BR for the inventory API's failures, picked by the English detail.
// Keep the fragments in sync with apps/api: `crates/inventory/module/src/
// app/error.rs` and `write_offs.rs`, `domain/src/status.rs` (why a unit
// can't leave), `domain/src/lib.rs`, catalog `text.rs` (names and notes),
// `app/transfers.rs` and `counts.rs`, and the RAISEs of migrations 0014,
// 0015, 0017 and 0027 (reserved units). The tests quote those details.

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
  | "reserved"
  | "missing"

export type UnitConflict = {
  code: string
  reason: UnitConflictReason
  /** `reserved`: until when a payment link holds it (an ISO instant). */
  until?: string
}

const CONFLICT_FRAGMENTS: ReadonlyArray<[string, UnitConflictReason]> = [
  ["already sold", "sold"],
  ["in another store", "other-store"],
  ["already written off", "written-off"],
  ["in transit", "in-transit"],
  ["reserved by a payment link", "reserved"],
]

const CONFLICT_WORDS: Record<UnitConflictReason, string> = {
  sold: "já vendida",
  "other-store": "está em outra loja",
  "written-off": "já baixada",
  "in-transit": "em transferência",
  reserved: "está reservada num link de pagamento",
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
    TAKEN_ACTIONS.some((action) =>
      error.detail.includes(`can't be ${action}: ${fragment}`)
    )
  )
  if (!match) return null
  const until = reservedUntil(error.detail)
  return { code, reason: match[1], ...(until && { until }) }
}

/** What a document does to the units it takes ("unit X can't be …"). */
const TAKEN_ACTIONS = ["written off", "transferred"] as const

/**
 * The code a receipt refused because it isn't part of the transfer (409
 * "unit X can't be received: it is not part of this transfer").
 *
 * @example notInTransfer(new ApiError(409, "unit 7K3QX9M can't be received: it is not part of this transfer", null)) // "7K3QX9M"
 */
export function notInTransfer(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const match =
    /^unit ([2-9A-HJKMNP-Z]{7}) can't be received: it is not part of this transfer/.exec(
      error.detail
    )
  return match?.[1] ?? null
}

/**
 * The open count a "Contar estoque" ran into (409 "store X already has an
 * open count <id>; close it first"): open it instead of a second one.
 *
 * @example openCountId(new ApiError(409, "store Natal already has an open count 0193…; close it first", null)) // "0193…"
 */
export function openCountId(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  return (
    /already has an open count (\S+); close it first$/.exec(
      error.detail
    )?.[1] ?? null
  )
}

/**
 * Whether a completion or closing was refused because it already happened
 * (409 "transfer X is already completed", "count X is already closed"):
 * after a lost answer, that means the first try worked.
 *
 * @example alreadySettled(new ApiError(409, "count c-1 is already closed", null)) // true
 */
export function alreadySettled(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 409) return false
  return /^(transfer \S+ is already completed|count \S+ is already closed)$/.test(
    error.detail
  )
}

/**
 * "já vendida", "está em outra loja"… for a unit in a list; a reserved one
 * also says `until` when.
 *
 * @example unitConflictWords("reserved", "2026-12-17T18:10:00Z") // "está reservada num link de pagamento até 17/12 às 15:10"
 */
export function unitConflictWords(
  reason: UnitConflictReason,
  until?: string
): string {
  return until ? reservedWords(until) : CONFLICT_WORDS[reason]
}

const NOT_FOUND =
  "Não encontrado. Pode ter sido removido, ou é de uma loja que você não acessa."

/** The next send gets a new key, so trying again is all it takes. */
const KEY_ALREADY_USED =
  "Nada foi registrado agora: o app repetiu um envio anterior. Confira e tente de novo."

/**
 * A pt-BR sentence for a failed inventory read or write. 404 never says
 * whether the thing exists in a store she can't see (the API answers 404
 * for both on purpose).
 *
 * @example inventoryErrorMessage(new ApiError(404, "store 0190… not found", null)) // "Não encontrado. …"
 */
export function inventoryErrorMessage(error: unknown): string {
  if (keyUsed(error)) return KEY_ALREADY_USED
  if (!(error instanceof ApiError)) return apiErrorMessage(error)
  const conflict = unitConflict(error)
  if (conflict)
    return `A unidade ${conflict.code} não pode sair (${unitConflictWords(conflict.reason, conflict.until)}).`
  const code = notInTransfer(error)
  if (code)
    return `A unidade ${code} não faz parte desta transferência. Separe-a e confira de onde veio.`
  if (error.status === 404) return NOT_FOUND
  const destination =
    /^only people of the destination store (.+) can receive or complete this transfer$/.exec(
      error.detail
    )?.[1]
  if (error.status === 403 && destination)
    return `Só quem está em ${destination} confirma a chegada e conclui esta transferência.`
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
  return moveConflictMessage(detail)
}

// Transfers and counts (apps/api app/transfers.rs, counts.rs, error.rs;
// migrations 0015 and 0017).
function moveConflictMessage(detail: string): string | null {
  if (detail.endsWith("has an open transfer; complete it first"))
    return "Esta loja tem uma transferência a caminho. Conclua a transferência antes de arquivar."
  if (detail.endsWith("has an open count; close it first"))
    return "Esta loja tem uma contagem aberta. Encerre a contagem antes de arquivar."
  if (/^transfer \S+ is already completed$/.test(detail))
    return "Esta transferência já foi concluída."
  if (
    /^count \S+ (is already closed|is closed; scans are read-only)$/.test(
      detail
    )
  )
    return "Esta contagem já foi encerrada."
  if (detail.includes("already has an open count"))
    return "Esta loja já tem uma contagem aberta."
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
  if (detail.startsWith("unit_codes must have between 1 and 200 codes"))
    return "No máximo 200 unidades por vez. Divida em duas."
  if (detail.startsWith("from_store_id and to_store_id must differ"))
    return "A loja de destino tem de ser outra. Escolha para onde as unidades vão."
  if (
    detail.endsWith(
      "still has units in transit: say whether they return or are lost"
    )
  )
    return "Ainda há unidades a caminho. Diga se voltam para a loja de origem ou se foram perdidas."
  return null
}

/** A write-off with no answer: it may have happened; the retry is safe. */
export const UNCERTAIN_WRITE_OFF =
  "Não deu para confirmar se a baixa foi registrada. Toque em “Dar baixa” de novo: se ela já foi registrada, não se repete."

/** A transfer with no answer: same key on the retry, so it's made once. */
export const UNCERTAIN_TRANSFER =
  "Não deu para confirmar se a transferência foi criada. Toque em “Tentar de novo”: se ela já foi criada, não se repete."

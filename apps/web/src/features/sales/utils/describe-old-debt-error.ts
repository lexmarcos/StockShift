import { ApiError } from "@/lib/api-client"
import { formatDay } from "@/utils/expiry"
import { formatSignedBrl } from "@/utils/money"

import { dayRangeWords } from "./business-day"

// pt-BR for the old debt routes' refusals, picked by the API's English
// detail. Keep the fragments in sync with apps/api `crates/sales`
// (`domain/src/old_debt.rs`, `module/src/app/error.rs`) and the RAISEs of
// migration 0036 (SSSAL, SSSUM, SSCUS). The tests quote them.

const FIX_CARD = "Corrija o arquivo da ficha e tente de novo."

/**
 * Whether voiding was refused because it already is (409 "old debt X is
 * already voided"): after a lost answer, the first try worked.
 *
 * @example alreadyVoided(new ApiError(409, "old debt d-1 is already voided", null)) // true
 */
export function alreadyVoided(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 409) return false
  return /^old debt \S+ is already voided$/.test(error.detail)
}

/**
 * Whether the idempotency key belongs to another request (409): only a new
 * key can go through.
 *
 * @example keyTaken(new ApiError(409, "idempotency key k was already used by another request", null)) // true
 */
export function keyTaken(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 409) return false
  return /^idempotency key \S+ was already used/.test(error.detail)
}

/**
 * An old debt's detail (404, 409 or 422) in pt-BR, or null when it isn't
 * one.
 *
 * @example oldDebtMessage("old debt d-1 is already voided") // "Esta dívida antiga já foi anulada."
 */
export function oldDebtMessage(detail: string): string | null {
  return stateMessage(detail) ?? sumMessage(detail) ?? fieldMessage(detail)
}

function stateMessage(detail: string): string | null {
  if (/^customer \S+ already has an old debt in this store/.test(detail))
    return "Esta pessoa já tem uma dívida antiga registrada nesta loja. Se ela estiver errada, anule na página da pessoa antes de registrar outra."
  if (/^customer \S+ is archived; unarchive them to record/.test(detail))
    return "Este cadastro está arquivado. Reative em Clientes antes de registrar a dívida."
  if (/^old debt \S+ is already voided$/.test(detail))
    return "Esta dívida antiga já foi anulada."
  if (/^old debt \S+ changes only by being voided$/.test(detail))
    return "Uma dívida antiga registrada não muda. Anule e registre de novo."
  if (/^old debt \S+ not found$/.test(detail))
    return "Esta dívida antiga não foi encontrada nas suas lojas."
  const settled =
    /^old debt \S+ can't be voided: payments already settled (\d+) cents of it$/.exec(
      detail
    )?.[1]
  if (settled)
    return `Um pagamento já abateu ${formatSignedBrl(Number(settled))} desta dívida: ela não pode mais ser anulada.`
  return null
}

const SUM =
  /^(?:old debt \S+: )?the balance is (-?\d+) cents but the card adds up to (-?\d+) cents/

function sumMessage(detail: string): string | null {
  const sum = SUM.exec(detail)
  if (sum?.[1] && sum[2])
    return `A soma da ficha não fecha: o saldo diz ${formatSignedBrl(Number(sum[1]))}, mas as linhas somam ${formatSignedBrl(Number(sum[2]))}. ${FIX_CARD}`
  if (/^old debt \S+ was recorded with \d+ lines, has \d+$/.test(detail))
    return "A ficha não foi salva por inteiro. Tente de novo."
  const late =
    /^old debt \S+: a line of (\S+) is after its balance's day, (\S+)$/.exec(
      detail
    )
  if (late?.[1] && late[2])
    return `Uma linha da ficha é de ${formatDay(late[1])}, depois da data do saldo (${formatDay(late[2])}). ${FIX_CARD}`
  return null
}

const DAY_RANGE =
  /^(as_of|due_on|lines\[(\d+)\]\.happened_on) is \S+; it must be between (\S+) and (\S+) \(/

const DAY_NAMES = new Map([
  ["as_of", "Data do saldo"],
  ["due_on", "Prazo"],
])

function fieldMessage(detail: string): string | null {
  const range = DAY_RANGE.exec(detail)
  if (range?.[1] && range[3] && range[4]) {
    const name = DAY_NAMES.get(range[1]) ?? `Linha ${Number(range[2]) + 1}`
    return `${name}: ${lowerFirst(dayRangeWords(range[3], range[4]))}`
  }
  if (/^as_of .* is not a date/.test(detail)) return "Escolha a data do saldo."
  if (/^due_on .* is not a date/.test(detail))
    return "Escolha a data do prazo, ou deixe sem prazo."
  if (detail.startsWith("opening_cents must be"))
    return `O valor antes da primeira linha não pode ser negativo. ${FIX_CARD}`
  if (detail.startsWith("lines must have at most"))
    return "A ficha passa de 300 linhas. Registre só o saldo, sem as linhas."
  const line = /^lines\[(\d+)\]\.(\w+)/.exec(detail)
  if (line?.[1] && line[2])
    return `Linha ${Number(line[1]) + 1}: ${lineProblem(line[2], detail)}. ${FIX_CARD}`
  if (detail.startsWith("note ") && detail.includes("longer than"))
    return "A observação passa de 500 caracteres. Encurte o texto."
  return null
}

function lineProblem(field: string, detail: string): string {
  if (field === "kind") return "diga se é compra ou pagamento"
  if (field === "amount_cents") return "o valor tem de ser maior que zero"
  if (field === "happened_on") return "a data não existe"
  return detail.endsWith("longer than 200 characters")
    ? "a descrição passa de 200 caracteres"
    : "a descrição tem algo que o app não aceita"
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

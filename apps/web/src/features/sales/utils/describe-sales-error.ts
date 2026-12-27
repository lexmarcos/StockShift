import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { reservedUntil, reservedWords } from "@/utils/reserved-unit"

import { dayRangeWords } from "./business-day"
import { chargeMessage } from "./describe-charge-error"
import { fiadoMessage } from "./describe-fiado-error"
import { keyTaken, oldDebtMessage } from "./describe-old-debt-error"
import { formatPhone } from "./phone"

// pt-BR for the sales API's failures, picked by the English detail. Keep the
// fragments in sync with apps/api: `crates/sales/module/src/app/error.rs`,
// `domain/src/lib.rs` (SalesRuleError), inventory's selling refusals
// (`domain/src/status.rs`, `app/selling.rs`: "unit X can't be sold: why")
// and the RAISEs of migrations 0021 (sales guards, "adds up") and 0014
// (archived store); fiado's in `describe-fiado-error.ts`, card charges' in
// `describe-charge-error.ts`, payment links' in
// `describe-payment-link-error.ts`, old debts' in
// `describe-old-debt-error.ts`. The tests quote those details.

const UNIT_CODE = "[2-9A-HJKMNP-Z]{7}"

/**
 * Why a unit can't be sold, in words: the lookup's `refusal` or the sale's
 * 409 ("already sold", "expired on 2026-12-01", "reserved by a payment link
 * until 2026-12-17T18:10:00Z"…).
 *
 * @example refusalWords("expired on 2026-12-01") // "venceu em 01/12/2026"
 */
export function refusalWords(refusal: string): string {
  const expired = /^expired on (\d{4}-\d{2}-\d{2})$/.exec(refusal)?.[1]
  if (expired) return `venceu em ${formatDay(expired)}`
  const reserved = reservedUntil(refusal)
  if (reserved) return reservedWords(reserved)
  const tooSoon =
    /^expires on (\d{4}-\d{2}-\d{2}), before the payment link does$/.exec(
      refusal
    )?.[1]
  if (tooSoon)
    return `vence em ${formatDay(tooSoon)}, antes do prazo do link de pagamento`
  if (refusal === "already sold") return "já foi vendida"
  if (refusal === "already written off") return "já foi baixada"
  if (refusal === "in another store") return "está em outra loja"
  if (refusal.startsWith("in transit")) return "está em transferência"
  return "não pode ser vendida agora"
}

const UNIT_REFUSED = new RegExp(
  `^unit (${UNIT_CODE}) (?:can't be sold: (.+)|is (reserved by .+)|(expires on .+))$`
)

/**
 * The unit `detail` names and why it can't be sold (or charged by link), or
 * null when it says something else.
 *
 * @example unitRefusal("unit 7K3QX9M can't be sold: already sold") // { code: "7K3QX9M", why: "já foi vendida" }
 */
export function unitRefusal(
  detail: string
): { code: string; why: string } | null {
  const [, code, ...refusals] = UNIT_REFUSED.exec(detail) ?? []
  const refusal = refusals.find(Boolean)
  return code && refusal ? { code, why: refusalWords(refusal) } : null
}

/**
 * The unit a sale (or a payment link) refused and why (409 "unit X can't be
 * sold: why"), or null for another error.
 *
 * @example saleUnitConflict(new ApiError(409, "unit 7K3QX9M can't be sold: already sold", null)) // { code: "7K3QX9M", why: "já foi vendida" }
 */
export function saleUnitConflict(
  error: unknown
): { code: string; why: string } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  return unitRefusal(error.detail)
}

/**
 * The unit a sale (or a lookup) didn't find: unknown, or in a store she
 * can't reach (the API doesn't say which).
 *
 * @example missingUnit(new ApiError(404, "unit 7K3QX9M not found", null)) // "7K3QX9M"
 */
export function missingUnit(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 404) return null
  return (
    new RegExp(`^unit (${UNIT_CODE}) not found$`).exec(error.detail)?.[1] ??
    null
  )
}

/**
 * The total the server computed when the payments didn't match it (422
 * "payments add up to X cents but the total is Y cents"): a store price
 * changed between the scan and the sale.
 *
 * @example serverTotal(new ApiError(422, "payments add up to 900 cents but the total is 1000 cents", null)) // 1000
 */
export function serverTotal(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null
  const total =
    /^payments add up to \d+ cents but the total is (\d+) cents$/.exec(
      error.detail
    )?.[1]
  return total === undefined ? null : Number(total)
}

/**
 * Whether a cancellation was refused because the sale already is (409
 * "sale X is already cancelled"): after a lost answer, the first try worked.
 *
 * @example alreadyCancelled(new ApiError(409, "sale s-1 is already cancelled", null)) // true
 */
export function alreadyCancelled(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 409) return false
  return /^sale \S+ is already cancelled$/.test(error.detail)
}

/**
 * The phone another customer already has (409 "phone X already belongs to
 * another customer; …"), as digits.
 *
 * @example phoneTaken(new ApiError(409, "phone 84998765432 already belongs to another customer; search by it to find them", null)) // "84998765432"
 */
export function phoneTaken(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  return (
    /^phone (\d+) already belongs to another customer/.exec(
      error.detail
    )?.[1] ?? null
  )
}

/** Which customer field a 422 is about, so the form puts it there. */
export function customerErrorField(error: unknown): "name" | "phone" | null {
  if (!(error instanceof ApiError)) return null
  if (phoneTaken(error) !== null) return "phone"
  if (error.status !== 422) return null
  if (error.detail.startsWith("phone ")) return "phone"
  if (error.detail.startsWith("name ")) return "name"
  return null
}

/** Statuses whose detail may speak of a card charge or an old debt. */
const REFUSALS = new Set([404, 409, 422])

const NOT_FOUND =
  "Não encontrado. Pode ter sido removido, ou é de uma loja que você não acessa."

/**
 * A pt-BR sentence for a failed sales or customers read or write. 404 never
 * says whether the thing exists in a store she can't see.
 *
 * @example salesErrorMessage(new ApiError(409, "sale s-1 is already cancelled", null)) // "Esta venda já foi cancelada."
 */
export function salesErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return apiErrorMessage(error)
  const known =
    unitMessage(error) ??
    (REFUSALS.has(error.status)
      ? (chargeMessage(error.detail) ?? oldDebtMessage(error.detail))
      : null) ??
    (error.status === 403
      ? "Você não tem permissão para isso. Peça a quem administra a conta."
      : null) ??
    (error.status === 409 ? conflictMessage(error.detail) : null) ??
    (error.status === 422 ? invalidMessage(error.detail) : null)
  if (known) return known
  if (error.status === 404) return notFoundMessage(error.detail)
  return apiErrorMessage(error)
}

/**
 * A failed "Receber pagamento" in pt-BR: like `salesErrorMessage`, but a
 * reused key (409) speaks of the payment, not of a sale.
 *
 * @example receiveErrorMessage(new ApiError(409, "idempotency key k was already used by another request", null)) // "Não deu para registrar o pagamento…"
 */
export function receiveErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    error.status === 409 &&
    /^idempotency key \S+ was already used/.test(error.detail)
  )
    return "Não deu para registrar o pagamento. Toque em “Receber pagamento” de novo."
  return salesErrorMessage(error)
}

/**
 * A refused old debt in pt-BR: like `salesErrorMessage`, but a reused key
 * (409) speaks of the debt, not of a sale.
 *
 * @example recordDebtErrorMessage(new ApiError(409, "idempotency key k was already used by another request", null)) // "Não deu para registrar a dívida…"
 */
export function recordDebtErrorMessage(error: unknown): string {
  return keyTaken(error)
    ? "Não deu para registrar a dívida. Toque em “Registrar dívida” de novo."
    : salesErrorMessage(error)
}

/**
 * A refused `POST /customers` for a card's new customer: a phone someone
 * has (maybe an archived one, which the search doesn't show) says where to
 * look.
 *
 * @example cardCustomerErrorMessage(new ApiError(409, "phone 84998765432 already belongs to another customer; search by it to find them", null)) // "O telefone (84) 99876-5432 já é de outro cadastro. …"
 */
export function cardCustomerErrorMessage(error: unknown): string {
  const phone = phoneTaken(error)
  return phone === null
    ? salesErrorMessage(error)
    : `O telefone ${formatPhone(phone)} já é de outro cadastro. Busque por ele e escolha a pessoa; se não aparecer, o cadastro está arquivado: reative em Clientes.`
}

/**
 * A refused `POST /card-charges` in pt-BR: like `salesErrorMessage`, but a
 * reused key (409) speaks of the charge, not of a sale.
 *
 * @example prepareErrorMessage(new ApiError(409, "idempotency key k was already used by another request", null)) // "Não deu para preparar a cobrança…"
 */
export function prepareErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    error.status === 409 &&
    /^idempotency key \S+ was already used/.test(error.detail)
  )
    return "Não deu para preparar a cobrança. Toque em “Continuar” de novo."
  return salesErrorMessage(error)
}

function unitMessage(error: ApiError): string | null {
  const conflict = saleUnitConflict(error)
  if (conflict) return `A unidade ${conflict.code} ${conflict.why}.`
  const missing = missingUnit(error)
  if (missing)
    return `Nenhuma unidade com a etiqueta ${missing} nas suas lojas. Confira se a etiqueta é desta empresa.`
  return null
}

function notFoundMessage(detail: string): string {
  if (detail.startsWith("customer "))
    return "Este cliente não foi encontrado. Escolha outro cliente."
  return NOT_FOUND
}

function conflictMessage(detail: string): string | null {
  if (/^sale \S+ is already cancelled$/.test(detail))
    return "Esta venda já foi cancelada."
  if (/^customer \S+ is archived; unarchive them/.test(detail))
    return "Este cliente está arquivado. Reative o cadastro dele em Clientes ou escolha outro."
  const phone = /^phone (\d+) already belongs/.exec(detail)?.[1]
  if (phone) return `O telefone ${formatPhone(phone)} já é de outro cliente.`
  if (/^store \S+ is archived; unarchive it/.test(detail))
    return "A loja desta venda está arquivada. Reative a loja em Conta › Lojas para cancelar a venda."
  if (/^idempotency key \S+ was already used/.test(detail))
    return "Não deu para registrar a venda. Toque em “Finalizar venda” de novo."
  return null
}

function invalidMessage(detail: string): string | null {
  const total =
    /^payments add up to \d+ cents but the total is (\d+) cents$/.exec(
      detail
    )?.[1]
  if (total)
    return `O total da venda agora é ${formatBrl(Number(total))}: algum preço mudou desde a leitura. Confira os itens e o pagamento.`
  const received =
    /^refunds add up to \d+ cents but (\d+) cents were received$/.exec(
      detail
    )?.[1]
  if (received)
    return `A devolução tem de somar ${formatBrl(Number(received))}, o que foi recebido.`
  const subtotal =
    /^discount of \d+ cents is more than the subtotal of (\d+) cents$/.exec(
      detail
    )?.[1]
  if (subtotal)
    return `O desconto passa do subtotal (${formatBrl(Number(subtotal))}). Diminua o desconto.`
  return fieldMessage(detail)
}

/** The day of a sale or a payment typed in later (`BusinessDate`). */
function dayMessage(detail: string): string | null {
  const range =
    /^(?:sold_on|received_on) is \S+; it must be between (\S+) \(\d+ days back\) and (\S+) \(today\)$/.exec(
      detail
    )
  if (range?.[1] && range[2]) return dayRangeWords(range[1], range[2])
  if (/^(?:sold_on|received_on) .* is not a date/.test(detail))
    return "Escolha a data."
  return null
}

function fieldMessage(detail: string): string | null {
  const day = dayMessage(detail)
  if (day) return day
  const fiado = fiadoMessage(detail)
  if (fiado) return fiado
  if (detail.includes("card_installments "))
    return "Confira em quantas vezes foi o cartão de crédito (de 1 a 12) e tente de novo."
  if (detail.startsWith("discount.percent"))
    return "Desconto em % vai de 0 a 100, com até 2 casas."
  if (detail.startsWith("phone "))
    return "Telefone com DDD, como (84) 99876-5432."
  if (detail.startsWith("name ") && detail.includes("must not be blank"))
    return "Escreva o nome do cliente."
  if (detail.startsWith("name ") && detail.includes("longer than"))
    return "O nome passa de 120 caracteres. Encurte o nome."
  if (detail.startsWith("reason ") && detail.includes("longer than"))
    return "O motivo passa de 500 caracteres. Encurte o texto."
  if (detail.startsWith("unit_codes must have between 1 and 200"))
    return "No máximo 200 itens por venda. Divida em duas vendas."
  if (detail.includes("has a wrong check character"))
    return "Código de etiqueta inválido: algum caractere está errado. Confira e digite de novo."
  if (detail.startsWith("search ") && detail.includes("longer than"))
    return "A busca passa de 120 caracteres. Encurte a busca."
  return null
}

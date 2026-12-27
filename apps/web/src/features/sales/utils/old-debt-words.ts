import type {
  CustomerAccount,
  OldDebtAllocationView,
  OldDebtView,
} from "@/types/api"
import { companyToday, formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

// An old debt (what someone owed on a paper card before the app) in words.
// The API judges its state on its own day, like an installment's.

/**
 * How a payment and a receipt name the old debt they settled.
 *
 * @example oldDebtName("2026-12-21") // "Dívida antiga, saldo de 21/12/2026"
 */
export function oldDebtName(asOf: string): string {
  return `Dívida antiga, saldo de ${formatDay(asOf)}`
}

/** @example deadlineWords(null) // "Sem prazo" */
export function deadlineWords(dueOn: string | null | undefined): string {
  return dueOn == null ? "Sem prazo" : `Prazo ${formatDay(dueOn)}`
}

/**
 * Where an old debt stands.
 *
 * @example oldDebtStateWords({ state: "late", days_late: 12, paid_cents: 1000, … }) // "Atrasada há 12 dias · pago R$ 10,00"
 */
export function oldDebtStateWords(
  debt: Pick<OldDebtView, "state" | "days_late" | "paid_cents" | "voided">
): string {
  if (debt.state === "paid") return "Paga"
  if (debt.state === "voided") return voidedWords(debt.voided ?? null)
  const paid =
    debt.paid_cents > 0 ? ` · pago ${formatBrl(debt.paid_cents)}` : ""
  if (debt.state === "open") return `Em aberto${paid}`
  const days = debt.days_late === 1 ? "1 dia" : `${debt.days_late} dias`
  return `Atrasada há ${days}${paid}`
}

function voidedWords(voided: OldDebtView["voided"]): string {
  if (!voided) return "Anulada"
  const day = formatDay(companyToday(new Date(voided.voided_at)))
  return `Anulada em ${day} por ${voided.voided_by.display_name}`
}

/** Whether an old debt still counts as owed. */
export function isOwing(debt: Pick<OldDebtView, "state">): boolean {
  return debt.state === "open" || debt.state === "late"
}

/**
 * The customer's old debt in a store that keeps another from being
 * recorded there: any but a voided one, paid ones too (the API's rule).
 *
 * @example standingOldDebt(account, "store-natal")?.state // "paid"
 */
export function standingOldDebt(
  account: CustomerAccount,
  storeId: string
): OldDebtView | undefined {
  return account.old_debts.find(
    (debt) => debt.store.id === storeId && debt.state !== "voided"
  )
}

/**
 * The whole old debt when a payment settled only part of it; undefined
 * when it settled all, or when the account doesn't list it.
 *
 * @example partOfOldDebt(allocation, account) // 15000
 */
export function partOfOldDebt(
  allocation: OldDebtAllocationView,
  account: CustomerAccount
): number | undefined {
  const whole = account.old_debts.find(
    (debt) => debt.id === allocation.old_debt_id
  )?.amount_cents
  return whole !== undefined && allocation.amount_cents < whole
    ? whole
    : undefined
}

/**
 * What a payment settled of an old debt.
 *
 * @example oldDebtAllocationWords(allocation, account) // "Dívida antiga, saldo de 21/12/2026 · R$ 50,00 de R$ 150,00"
 */
export function oldDebtAllocationWords(
  allocation: OldDebtAllocationView,
  account: CustomerAccount
): string {
  const whole = partOfOldDebt(allocation, account)
  const amount = formatBrl(allocation.amount_cents)
  return `${oldDebtName(allocation.as_of)} · ${
    whole === undefined ? amount : `${amount} de ${formatBrl(whole)}`
  }`
}

/**
 * What a payment settles first, said before receiving: old debts come
 * before any installment (the API's order).
 *
 * @example settlingWords(account) // "O pagamento abate primeiro a dívida antiga, depois as parcelas mais antigas."
 */
export function settlingWords(account: CustomerAccount): string {
  const old = account.old_debts.filter(isOwing).length
  if (old === 0) return "O pagamento quita as parcelas mais antigas primeiro."
  const debts = old === 1 ? "a dívida antiga" : "as dívidas antigas"
  const installments = account.installments.some(({ installment }) =>
    isOwing(installment)
  )
  return installments
    ? `O pagamento abate primeiro ${debts}, depois as parcelas mais antigas.`
    : `O pagamento abate ${debts}.`
}

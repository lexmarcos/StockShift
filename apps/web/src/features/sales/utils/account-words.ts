import type {
  AccountInstallment,
  AllocationView,
  CustomerAccount,
  ReceivedPayment,
} from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { installmentName } from "./installment-words"
import { isOwing, oldDebtAllocationWords } from "./old-debt-words"

// A customer's fiado account as she reads it: what to suggest when she
// receives, and what each payment settled.

type AmountChoice = { label: string; cents: number }

/**
 * The amounts "Receber pagamento" offers, the suggested one first: what is
 * late (what she is collecting), else what a payment settles first of the
 * rest (an old debt, or the next installment), then everything owed.
 * Amounts of 0 and repeats are left out.
 *
 * @example amountChoices(account)[0] // { label: "Atrasado", cents: 5000 }
 */
export function amountChoices(account: CustomerAccount): AmountChoice[] {
  const choices: AmountChoice[] = [
    { label: "Atrasado", cents: account.late_cents },
    nextChoice(account),
    { label: "Tudo", cents: account.balance_cents },
  ]
  return choices.filter(
    (choice, at) =>
      choice.cents > 0 &&
      choices.findIndex((other) => other.cents === choice.cents) === at
  )
}

function nextChoice(account: CustomerAccount): AmountChoice {
  const old = account.old_debts.find((debt) => debt.state === "open")
  if (old) return { label: "Dívida antiga", cents: old.open_cents }
  const next = account.installments.find(
    (line) => line.installment.state === "open"
  )?.installment
  return {
    label: "Próxima parcela",
    cents: next ? next.amount_cents - next.paid_cents : 0,
  }
}

/** What one debt of the account is worth now, and where it stands. */
function standings(
  account: Pick<CustomerAccount, "installments" | "old_debts">
) {
  return [
    ...account.old_debts.map((debt) => ({
      state: debt.state,
      cents: debt.open_cents,
    })),
    ...account.installments.map(({ installment }) => ({
      state: installment.state,
      cents: installment.amount_cents - installment.paid_cents,
    })),
  ]
}

/**
 * The account as a payment received on `day` meets it: only sales made and
 * old debts true until then (nobody pays a debt before it exists), what
 * they still owe.
 *
 * @example accountUntil(account, "2026-11-30").balance_cents // 1000
 */
export function accountUntil(
  account: CustomerAccount,
  day: string
): CustomerAccount {
  const installments = account.installments.filter(
    (line) => line.sold_on <= day
  )
  const old_debts = account.old_debts.filter((debt) => debt.as_of <= day)
  if (
    installments.length === account.installments.length &&
    old_debts.length === account.old_debts.length
  )
    return account
  const owing = standings({ installments, old_debts }).filter(isOwing)
  const total = (debts: typeof owing) =>
    debts.reduce((sum, debt) => sum + debt.cents, 0)
  return {
    ...account,
    installments,
    old_debts,
    balance_cents: total(owing),
    late_cents: total(owing.filter((debt) => debt.state === "late")),
  }
}

/**
 * The account's installment a payment's allocation went to (its count of
 * installments and whole amount); undefined when the account doesn't list
 * it.
 *
 * @example allocatedInstallment(allocation, account)?.installment_count // 3
 */
export function allocatedInstallment(
  allocation: AllocationView,
  account: CustomerAccount
): AccountInstallment | undefined {
  return account.installments.find(
    (each) =>
      each.sale_id === allocation.sale_id &&
      each.installment.number === allocation.number
  )
}

/**
 * One allocation of a payment: which installment and how much of it.
 *
 * @example allocationWords(allocation, account) // "Parcela 2 de 3 · vencimento 10/02/2027 · R$ 16,67 de R$ 33,33"
 */
export function allocationWords(
  allocation: AllocationView,
  account: CustomerAccount
): string {
  const line = allocatedInstallment(allocation, account)
  const name = line
    ? installmentName(allocation.number, line.installment_count)
    : `Parcela ${allocation.number}`
  const whole = line?.installment.amount_cents
  const amount =
    whole !== undefined && allocation.amount_cents < whole
      ? `${formatBrl(allocation.amount_cents)} de ${formatBrl(whole)}`
      : formatBrl(allocation.amount_cents)
  return `${name} · vencimento ${formatDay(allocation.due_on)} · ${amount}`
}

/**
 * Everything a payment settled, in the order it did: old debts, then
 * installments. `key` tells the lines apart in a list.
 *
 * @example settledLines(payment, account).map((line) => line.words) // ["Dívida antiga, saldo de 21/12/2026 · R$ 50,00"]
 */
export function settledLines(
  payment: ReceivedPayment,
  account: CustomerAccount
): Array<{ key: string; words: string }> {
  return [
    ...payment.old_debt_allocations.map((allocation) => ({
      key: allocation.old_debt_id,
      words: oldDebtAllocationWords(allocation, account),
    })),
    ...payment.allocations.map((allocation) => ({
      key: `${allocation.sale_id}:${allocation.number}`,
      words: allocationWords(allocation, account),
    })),
  ]
}

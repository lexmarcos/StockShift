import type {
  AccountInstallment,
  AllocationView,
  CustomerAccount,
} from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { installmentName } from "./installment-words"

// A customer's fiado account as she reads it: what to suggest when she
// receives, and what each payment settled.

type AmountChoice = { label: string; cents: number }

/**
 * The amounts "Receber pagamento" offers, the suggested one first: what is
 * late (what she is collecting), else the next installment still open
 * (what the payment settles first), then everything owed. Amounts of 0
 * and repeats are left out.
 *
 * @example amountChoices(account)[0] // { label: "Atrasado", cents: 5000 }
 */
export function amountChoices(account: CustomerAccount): AmountChoice[] {
  const next = account.installments.find(
    (line) => line.installment.state === "open"
  )?.installment
  const choices: AmountChoice[] = [
    { label: "Atrasado", cents: account.late_cents },
    {
      label: "Próxima parcela",
      cents: next ? next.amount_cents - next.paid_cents : 0,
    },
    { label: "Tudo", cents: account.balance_cents },
  ]
  return choices.filter(
    (choice, at) =>
      choice.cents > 0 &&
      choices.findIndex((other) => other.cents === choice.cents) === at
  )
}

/**
 * The account as a payment received on `day` meets it: only sales made
 * until then (nobody pays a debt before it exists), what they still owe.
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
  if (installments.length === account.installments.length) return account
  const owed = (states: readonly string[]) =>
    installments
      .filter(({ installment }) => states.includes(installment.state))
      .reduce(
        (sum, { installment }) =>
          sum + installment.amount_cents - installment.paid_cents,
        0
      )
  return {
    ...account,
    installments,
    balance_cents: owed(["open", "late"]),
    late_cents: owed(["late"]),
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

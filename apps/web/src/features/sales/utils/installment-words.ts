import type { InstallmentView } from "@/types/api"
import { formatBrl } from "@/utils/money"

// An installment's state in words, never by color alone: the API judges it
// on its clock's day (America/Fortaleza) and sends `days_late`.

/**
 * Where an installment stands, as she reads it.
 *
 * @example installmentStateWords({ state: "late", days_late: 12, paid_cents: 0, … }) // "Atrasada há 12 dias"
 * @example installmentStateWords({ state: "open", paid_cents: 1000, … }) // "Em aberto · pago R$ 10,00"
 */
export function installmentStateWords(installment: InstallmentView): string {
  const partly =
    installment.paid_cents > 0
      ? ` · pago ${formatBrl(installment.paid_cents)}`
      : ""
  if (installment.state === "paid") return "Paga"
  if (installment.state === "voided") return "Cancelada"
  if (installment.state === "late")
    return `${lateWords(installment.days_late)}${partly}`
  return `Em aberto${partly}`
}

/** @example lateWords(1) // "Atrasada há 1 dia" */
function lateWords(days: number): string {
  return days === 1 ? "Atrasada há 1 dia" : `Atrasada há ${days} dias`
}

/**
 * "Parcela 2 de 3".
 *
 * @example installmentName(2, 3) // "Parcela 2 de 3"
 */
export function installmentName(number: number, count: number): string {
  return `Parcela ${number} de ${count}`
}

/**
 * Days late as a phrase for the late list.
 *
 * @example daysLateWords(40) // "há 40 dias"
 */
export function daysLateWords(days: number): string {
  return days === 1 ? "há 1 dia" : `há ${days} dias`
}

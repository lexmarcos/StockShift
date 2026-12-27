/**
 * What a customer has past due, counted in words: installments, old debts
 * (from a paper card, before the app) or both. Shared by the late list and
 * the fiado report; the days come from whoever says it.
 *
 * @example lateDebtWords({ late_installments: 2, late_old_debts: 0 }) // "2 parcelas atrasadas"
 * @example lateDebtWords({ late_installments: 1, late_old_debts: 1 }) // "Dívida antiga e 1 parcela atrasadas"
 */
export function lateDebtWords(late: {
  late_installments: number
  late_old_debts: number
}): string {
  const { late_installments: installments, late_old_debts: old } = late
  const parts = [
    old === 1 ? "Dívida antiga" : old > 1 ? `${old} dívidas antigas` : null,
    installments === 1
      ? "1 parcela"
      : installments > 1
        ? `${installments} parcelas`
        : null,
  ].filter((part) => part !== null)
  const adjective = installments + old === 1 ? "atrasada" : "atrasadas"
  return `${parts.join(" e ")} ${adjective}`
}

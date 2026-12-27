import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"

import { chargeGap, discountMore } from "../utils/charge-gap"
import type { SaleDraft } from "../utils/sale-draft"
import { fixedCharge } from "../utils/sale-money"

/**
 * When the total moved after InfinitePay charged: both numbers and the
 * ways out. Higher: discount the difference (or split it, with "Outra
 * forma" above). Lower: give the money back and charge again.
 *
 * `stopped`: she tried to finish with it, so it takes the focus.
 *
 * @example <ChargeGapNotice draft={draft} stopped={false} onDiscount={setDraft} onRelease={ask} />
 */
export function ChargeGapNotice(props: {
  draft: SaleDraft
  stopped: boolean
  onDiscount: (edit: (draft: SaleDraft) => SaleDraft) => void
  onRelease: (index: number) => void
}) {
  const gap = chargeGap(props.draft)
  if (!gap) return null
  const total = formatBrl(gap.totalCents)
  if (gap.kind === "short")
    return (
      <Notice
        stopped={props.stopped}
        text={`O total da venda é ${total}, mas o pagamento soma ${formatBrl(gap.paidCents)}. Dê desconto da diferença ou receba o resto de outra forma.`}
        action={`Dar desconto de ${formatBrl(gap.missing)}`}
        onAction={() => props.onDiscount((d) => discountMore(d, gap.missing))}
      />
    )
  const charged = props.draft.payments.findIndex((row) => fixedCharge(row))
  return (
    <Notice
      stopped={props.stopped}
      text={`O total da venda é ${total}, mas o cartão já pagou ${formatBrl(gap.chargedCents)}: ${formatBrl(gap.extra)} a mais. Falta ler algum item? Se não, devolva o dinheiro no InfinitePay e cobre de novo o valor certo.`}
      action="Devolver e cobrar de novo"
      onAction={() => props.onRelease(charged)}
    />
  )
}

function Notice(props: {
  text: string
  action: string
  stopped: boolean
  onAction: () => void
}) {
  return (
    <div
      data-problem={props.stopped || undefined}
      tabIndex={-1}
      aria-live="polite"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3 outline-none"
    >
      <p className="text-base font-medium">{props.text}</p>
      <Button variant="outline" size="lg" onClick={props.onAction}>
        {props.action}
      </Button>
    </div>
  )
}

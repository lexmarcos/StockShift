import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"
import { formatBrl } from "@/utils/money"

import { saleTotal } from "../utils/charge-terms"
import { paymentSummary } from "../utils/payment-summary"
import type { SaleDraft } from "../utils/sale-draft"

/**
 * "R$ 119,90 · Cartão de crédito em 3x" above the main button: what she is
 * about to finish, wherever the page is scrolled. A tap goes to the payment.
 * Silent for a screen reader while labels are read (the scanner already
 * says each one); the main button is described by it (`id`) instead.
 *
 * @example <SaleSummary id={id} draft={draft} onOpen={goToPayment} />
 */
export function SaleSummary(props: {
  id: string
  draft: SaleDraft
  onOpen: () => void
}) {
  const payment = paymentSummary(props.draft)
  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-3 rounded-2xl text-left text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      onClick={props.onOpen}
    >
      <span
        id={props.id}
        className="flex min-w-0 flex-1 items-baseline justify-between gap-3"
      >
        <span className="shrink-0 text-lg font-semibold tabular-nums">
          <span className="sr-only">Total: </span>
          {formatBrl(saleTotal(props.draft))}
          <span className="sr-only">, </span>
        </span>
        <span
          className={cn(
            "min-w-0 text-right text-balance tabular-nums",
            payment.todo && "font-medium text-link"
          )}
        >
          {payment.text}
        </span>
      </span>
      <span className="sr-only">. Ver pagamento</span>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className="-ml-2 size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
    </button>
  )
}

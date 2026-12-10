import { formatBrl } from "@/utils/money"

/**
 * Subtotal, discount (only when there is one) and the total, larger: what
 * the customer pays.
 *
 * @example <SaleTotals subtotal={25980} discount={980} />
 */
export function SaleTotals(props: { subtotal: number; discount: number }) {
  const total = Math.max(0, props.subtotal - props.discount)
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-base tabular-nums">
      <dt className="text-muted-foreground">Subtotal</dt>
      <dd className="text-right">{formatBrl(props.subtotal)}</dd>
      {props.discount > 0 && (
        <>
          <dt className="text-muted-foreground">Desconto</dt>
          <dd className="text-right">− {formatBrl(props.discount)}</dd>
        </>
      )}
      <dt className="text-lg font-medium">Total</dt>
      <dd className="text-right text-lg font-medium">{formatBrl(total)}</dd>
    </dl>
  )
}

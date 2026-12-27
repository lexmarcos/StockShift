import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"

import { installmentsWords } from "../utils/charge-terms"
import { MAX_CARD_INSTALLMENTS } from "../utils/payment-methods"

function options(cents: number): { value: string; label: string }[] {
  return Array.from({ length: MAX_CARD_INSTALLMENTS }, (_, index) => ({
    value: String(index + 1),
    label: cents > 0 ? installmentsWords(cents, index + 1) : `${index + 1}x`,
  }))
}

/**
 * In how many installments a credit card payment is made: asked once,
 * whether InfinitePay's app charges it or another card machine did.
 * `amountCents` adds what each one comes to ("3x de R$ 23,30").
 *
 * @example <CardInstallmentsField value={1} onChange={setCount} />
 */
export function CardInstallmentsField(props: {
  value: number
  amountCents?: number | undefined
  disabled?: boolean
  onChange: (count: number) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Em quantas vezes?</Label>
      <ResponsiveSelect
        id={id}
        options={options(props.amountCents ?? 0)}
        value={String(props.value)}
        placeholder="Quantas vezes"
        disabled={props.disabled}
        onValueChange={(value) => {
          if (value) props.onChange(Number(value))
        }}
      />
    </div>
  )
}

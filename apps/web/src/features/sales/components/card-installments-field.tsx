import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"

import { MAX_CARD_INSTALLMENTS } from "../utils/payment-methods"

const OPTIONS = Array.from({ length: MAX_CARD_INSTALLMENTS }, (_, index) => ({
  value: String(index + 1),
  label: `${index + 1}x`,
}))

/**
 * In how many installments a credit card payment was made on a card
 * machine other than InfinitePay's app (the app can't know it).
 *
 * @example <CardInstallmentsField value={1} onChange={setCount} />
 */
export function CardInstallmentsField(props: {
  value: number
  disabled?: boolean
  onChange: (count: number) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Em quantas vezes?</Label>
      <ResponsiveSelect
        id={id}
        options={OPTIONS}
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

import { useId } from "react"

import { RadioButtons } from "@/components/form/radio-buttons"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"

import type { PaymentMethod } from "../utils/payment-methods"
import { changeMethod, rowMethods } from "../utils/payment-rows"
import type { PaymentRow } from "../utils/sale-money"

type Props = {
  label: string
  rows: readonly PaymentRow[]
  index: number
  /** A sale's payments offer "Fiado" (one row at most); `today` is its day. */
  fiado?: { today: string } | undefined
  /**
   * A sale's payment is asked, every method in sight, with what to say when
   * none was chosen; a refund starts on how the money came in, in a list.
   */
  asks?: { problem: string | null } | undefined
  disabled?: boolean | undefined
  onChange: (rows: PaymentRow[]) => void
}

/**
 * The method of one row of a money list.
 *
 * @example <RowMethod label="Forma de pagamento" rows={rows} index={0} asks={{ problem: null }} onChange={setRows} />
 */
export function RowMethod(props: Props) {
  const id = useId()
  const { rows, index, fiado, asks } = props
  const options = rowMethods(rows, index, fiado !== undefined)
  const value = rows[index]?.method ?? null
  const choose = (method: PaymentMethod) =>
    props.onChange(changeMethod(rows, index, method, fiado?.today ?? ""))
  if (asks)
    return (
      <RadioButtons
        label={props.label}
        options={options}
        value={value}
        problem={value === null ? asks.problem : null}
        disabled={props.disabled}
        onChange={choose}
      />
    )
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{props.label}</Label>
      <ResponsiveSelect
        id={id}
        options={options}
        value={value}
        placeholder="Escolha a forma"
        disabled={props.disabled}
        onValueChange={(picked) => {
          const method = options.find((option) => option.value === picked)
          if (method) choose(method.value)
        }}
      />
    </div>
  )
}

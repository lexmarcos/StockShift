import type { ComponentProps } from "react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"

import { formatAmount, parseBrlToCents } from "../utils/money"

type MoneyInputProps = Omit<
  ComponentProps<"input">,
  "type" | "value" | "onChange"
> & {
  value: string
  onChange: (value: string) => void
}

/**
 * A price in reais: "R$" in front, the decimal keypad on phones, text
 * kept as typed (no float, no cursor jumps) and tidied to "1.234,50" when
 * she leaves the field. The form turns it into cents on submit.
 *
 * @example <MoneyInput {...field} />
 */
export function MoneyInput({
  value,
  onChange,
  onBlur,
  ...props
}: MoneyInputProps) {
  return (
    <InputGroup>
      <InputGroupAddon>R$</InputGroupAddon>
      <InputGroupInput
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        className="tabular-nums"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          const parsed = parseBrlToCents(value)
          if (parsed.ok) onChange(formatAmount(parsed.cents))
          onBlur?.(event)
        }}
      />
    </InputGroup>
  )
}

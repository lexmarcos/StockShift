import { useId } from "react"

import { MoneyInput } from "@/components/form/money-input"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"

import type { DiscountInput, DiscountKind } from "../utils/sale-money"

const KINDS: ReadonlyArray<{
  kind: DiscountKind
  label: string
  name: string
}> = [
  { kind: "cents", label: "R$", name: "Desconto em reais" },
  { kind: "percent", label: "%", name: "Desconto em porcentagem" },
]

/**
 * "Desconto" on the whole sale (never per item): in reais or as a
 * percent, chosen with two buttons; the screen shows what it takes off.
 *
 * @example <DiscountField value={draft.discount} problem={problem} onChange={(discount) => change((d) => ({ ...d, discount }))} />
 */
export function DiscountField(props: {
  value: DiscountInput
  problem: string | null
  disabled?: boolean
  onChange: (value: DiscountInput) => void
}) {
  const id = useId()
  const { value } = props
  const current = KINDS.find((k) => k.kind === value.kind) ?? KINDS[0]
  const invalid = props.problem !== null
  const control = {
    id,
    disabled: props.disabled,
    "aria-label": current?.name,
    "aria-invalid": invalid,
    "aria-describedby": invalid ? `${id}-error` : undefined,
  }
  const setText = (text: string) => props.onChange({ ...value, text })
  return (
    <FieldSet className="gap-3" disabled={props.disabled}>
      <FieldLegend variant="label">Desconto</FieldLegend>
      <div className="flex gap-2">
        {KINDS.map((option) => (
          <Button
            key={option.kind}
            variant={option.kind === value.kind ? "secondary" : "outline"}
            aria-pressed={option.kind === value.kind}
            onClick={() => props.onChange({ kind: option.kind, text: "" })}
          >
            {option.label}
          </Button>
        ))}
        <div className="min-w-0 flex-1">
          {value.kind === "cents" ? (
            <MoneyInput {...control} value={value.text} onChange={setText} />
          ) : (
            <InputGroup>
              <InputGroupInput
                {...control}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                className="tabular-nums"
                value={value.text}
                onChange={(event) => setText(event.target.value)}
              />
              <InputGroupAddon align="inline-end">%</InputGroupAddon>
            </InputGroup>
          )}
        </div>
      </div>
      {props.problem && (
        <FieldError id={`${id}-error`}>{props.problem}</FieldError>
      )}
    </FieldSet>
  )
}

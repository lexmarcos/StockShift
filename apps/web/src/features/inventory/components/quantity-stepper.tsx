import { MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

type QuantityStepperProps = {
  id: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  /** What is counted, for the buttons' names: "Kaiak · 100 ml". */
  subject: string
  disabled?: boolean
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

/**
 * A quantity with − and + (a choice before typing), and the number keypad
 * for a box of 48. Out-of-range typing snaps back on blur.
 *
 * @example <QuantityStepper id={id} value={3} onChange={set} min={1} max={500} subject="Kaiak" />
 */
export function QuantityStepper(props: QuantityStepperProps) {
  const [typed, setTyped] = useState<string | null>(null)
  const clamp = (n: number) => Math.min(props.max, Math.max(props.min, n))
  const commit = () => {
    if (typed === null) return
    const parsed = Number.parseInt(typed, 10)
    props.onChange(clamp(Number.isNaN(parsed) ? props.value : parsed))
    setTyped(null)
  }
  return (
    <InputGroup>
      <InputGroupAddon>
        <InputGroupButton
          size="icon-sm"
          aria-label={`Menos uma unidade de ${props.subject}`}
          disabled={props.disabled || props.value <= props.min}
          onClick={() => props.onChange(clamp(props.value - 1))}
        >
          <HugeiconsIcon icon={MinusSignIcon} aria-hidden />
        </InputGroupButton>
      </InputGroupAddon>
      <InputGroupInput
        id={props.id}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        className="text-center tabular-nums"
        disabled={props.disabled}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={props["aria-invalid"]}
        value={typed ?? String(props.value)}
        onChange={(event) => setTyped(event.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit()
        }}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-sm"
          aria-label={`Mais uma unidade de ${props.subject}`}
          disabled={props.disabled || props.value >= props.max}
          onClick={() => props.onChange(clamp(props.value + 1))}
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

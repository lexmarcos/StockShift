import { useId, type ReactNode } from "react"

import { MoneyInput } from "@/components/form/money-input"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { entryExpiryWarning } from "@/utils/expiry"
import {
  parseMonthYear,
  tidyMonthYear,
  typeMonthYear,
} from "@/utils/expiry-month"

import { MAX_ITEM_QUANTITY } from "../utils/entry-draft"
import { QuantityStepper } from "./quantity-stepper"

// The fields of an entry's line, shared by the line's card on "Dar entrada"
// and by "Produto novo" (a product registered with its line). Each shows
// its problem once she asked to go on (before that, typing isn't nagged).

type LineA11y = {
  id: string
  "aria-invalid": boolean
  "aria-describedby"?: string
}

function LineField(props: {
  label: string
  error?: string
  hint?: string | null
  children: (a11y: LineA11y) => ReactNode
}) {
  const id = useId()
  const hintId = `${id}-hint`
  const message = props.error ?? props.hint
  return (
    <Field data-invalid={props.error !== undefined}>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      {props.children({
        id,
        "aria-invalid": props.error !== undefined,
        "aria-describedby": message ? hintId : undefined,
      })}
      {props.error ? (
        <FieldError id={hintId}>{props.error}</FieldError>
      ) : (
        props.hint && (
          <FieldDescription id={hintId}>{props.hint}</FieldDescription>
        )
      )}
    </Field>
  )
}

type LineFieldProps<T> = {
  value: T
  error?: string
  onChange: (value: T) => void
}

/** "Lote (opcional)", typed as printed (capitals, no spell check). */
export function LotField(props: LineFieldProps<string>) {
  return (
    <LineField label="Lote (opcional)" error={props.error}>
      {(a11y) => (
        <Input
          {...a11y}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      )}
    </LineField>
  )
}

/**
 * "Validade (mês/ano)": the slash goes in after the month, tidied on blur,
 * with a warning when it's short or past (judged on the month's last day).
 *
 * @example <ExpiryField value="03/28" today="2026-12-09" onChange={set} />
 */
export function ExpiryField(props: LineFieldProps<string> & { today: string }) {
  const expiry = parseMonthYear(props.value)
  const warning =
    expiry.ok && expiry.expiresOn
      ? entryExpiryWarning(expiry.expiresOn, props.today)
      : null
  return (
    <LineField label="Validade (mês/ano)" error={props.error} hint={warning}>
      {(a11y) => (
        <Input
          {...a11y}
          inputMode="numeric"
          autoComplete="off"
          placeholder="MM/AA"
          value={props.value}
          onChange={(event) =>
            props.onChange(typeMonthYear(event.target.value))
          }
          onBlur={() => {
            const tidy = tidyMonthYear(props.value)
            if (tidy !== props.value) props.onChange(tidy)
          }}
        />
      )}
    </LineField>
  )
}

/** "Quantidade" with − and +; `subject` names the buttons ("Kaiak · 25 ml"). */
export function QuantityField(
  props: LineFieldProps<number> & { subject: string }
) {
  return (
    <LineField label="Quantidade" error={props.error}>
      {(a11y) => (
        <QuantityStepper
          {...a11y}
          value={props.value}
          min={1}
          max={MAX_ITEM_QUANTITY}
          subject={props.subject}
          onChange={props.onChange}
        />
      )}
    </LineField>
  )
}

/** "Custo por unidade"; `hint` says what it means where that isn't obvious. */
export function CostField(
  props: LineFieldProps<string> & { hint?: string | null }
) {
  return (
    <LineField label="Custo por unidade" error={props.error} hint={props.hint}>
      {(a11y) => (
        <MoneyInput {...a11y} value={props.value} onChange={props.onChange} />
      )}
    </LineField>
  )
}

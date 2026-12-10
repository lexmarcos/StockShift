import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"

import { MoneyInput } from "@/components/form/money-input"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { formatAmount, formatBrl } from "@/utils/money"

import {
  isOfferedMethod,
  MAX_PAYMENT_ROWS,
  OFFERED_METHODS,
  paymentMethodLabel,
} from "../utils/payment-methods"
import { addRow, changeRow, removeRow } from "../utils/payment-rows"
import { rowCents, rowsCents, type PaymentRow } from "../utils/sale-money"

/** The words of one money list: a sale's payments or a cancellation's refunds. */
export type PaymentRowsWords = {
  /** "Pagamento", "Devolução": the group's legend and each row's ("Pagamento 2"). */
  legend: string
  /** "Dividir pagamento". */
  split: string
  /** When there's nothing to pay or give back. */
  nothing: string
}

type Props = {
  words: PaymentRowsWords
  rows: readonly PaymentRow[]
  targetCents: number
  problem: string | null
  disabled?: boolean
  onChange: (rows: PaymentRow[]) => void
}

/**
 * How the money moves: one method covering `targetCents` by default;
 * "Dividir pagamento" gives each method its own amount and says what's
 * still missing (or over), with "Completar com Pix" to fill the gap.
 * Shared by the sale's payments and a cancellation's refunds.
 *
 * @example <PaymentRowsField words={PAYMENT_ROWS_WORDS} rows={draft.payments} targetCents={total} problem={null} onChange={setRows} />
 */
export function PaymentRowsField(props: Props) {
  if (props.targetCents === 0)
    return (
      <section className="flex flex-col gap-2">
        <h3 className="text-base font-medium">{props.words.legend}</h3>
        <p className="text-base text-muted-foreground">{props.words.nothing}</p>
      </section>
    )
  return props.rows.length === 1 ? (
    <SingleMethod {...props} />
  ) : (
    <SplitRows {...props} />
  )
}

function methodOptions() {
  return OFFERED_METHODS.map(({ value, label }) => ({ value, label }))
}

function SingleMethod(props: Props) {
  const id = useId()
  const [row] = props.rows
  if (!row) return null
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{props.words.legend}</Label>
        <ResponsiveSelect
          id={id}
          options={methodOptions()}
          value={row.method}
          placeholder="Escolha a forma"
          disabled={props.disabled}
          onValueChange={(method) => {
            if (method && isOfferedMethod(method))
              props.onChange(changeRow(props.rows, 0, { method }))
          }}
        />
      </div>
      {props.problem && <FieldError>{props.problem}</FieldError>}
      {!props.disabled && (
        <Button
          variant="outline"
          size="lg"
          onClick={() => props.onChange(addRow(props.rows))}
        >
          {props.words.split}
        </Button>
      )}
    </div>
  )
}

function SplitRows(props: Props) {
  const missing = props.targetCents - rowsCents(props.rows)
  return (
    <FieldSet className="gap-3" disabled={props.disabled}>
      <FieldLegend variant="label">{props.words.legend}</FieldLegend>
      {props.rows.map((row, index) => (
        <SplitRow
          // Rows have no identity of their own: position is what she sees.
          key={index}
          {...props}
          row={row}
          index={index}
        />
      ))}
      <p aria-live="polite" className="text-base font-medium tabular-nums">
        {balanceWords(missing)}
      </p>
      {props.problem && <FieldError>{props.problem}</FieldError>}
      {!props.disabled && <SplitActions {...props} missing={missing} />}
    </FieldSet>
  )
}

function balanceWords(missing: number): string {
  if (missing > 0) return `Falta ${formatBrl(missing)}`
  if (missing < 0) return `${formatBrl(-missing)} a mais`
  return "Valores fecham o total"
}

function SplitRow(props: Props & { row: PaymentRow; index: number }) {
  const id = useId()
  const name = `${props.words.legend} ${props.index + 1}`
  return (
    <fieldset className="flex items-end gap-2 rounded-2xl border p-3">
      <legend className="sr-only">{name}</legend>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Label htmlFor={`${id}-method`}>Forma</Label>
        <ResponsiveSelect
          id={`${id}-method`}
          options={methodOptions()}
          value={props.row.method}
          placeholder="Escolha a forma"
          onValueChange={(method) => {
            if (method && isOfferedMethod(method))
              props.onChange(changeRow(props.rows, props.index, { method }))
          }}
        />
      </div>
      <div className="flex w-36 shrink-0 flex-col gap-2">
        <Label htmlFor={`${id}-amount`}>Valor</Label>
        <MoneyInput
          id={`${id}-amount`}
          value={props.row.amount}
          onChange={(amount) =>
            props.onChange(changeRow(props.rows, props.index, { amount }))
          }
        />
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Tirar ${name}`}
        onClick={() => props.onChange(removeRow(props.rows, props.index))}
      >
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
      </Button>
    </fieldset>
  )
}

/** "Completar com Pix" (the gap goes to the last row without an amount, else the last row). */
function SplitActions(props: Props & { missing: number }) {
  const blank = props.rows.findLastIndex((row) => rowCents(row) === 0)
  const target = blank === -1 ? props.rows.length - 1 : blank
  const targetRow = props.rows[target]
  const complete = () => {
    if (!targetRow) return
    const amount = formatAmount(rowCents(targetRow) + props.missing)
    props.onChange(changeRow(props.rows, target, { amount }))
  }
  return (
    <div className="flex flex-wrap gap-2">
      {props.missing > 0 && targetRow && (
        <Button variant="secondary" size="lg" onClick={complete}>
          Completar com {paymentMethodLabel(targetRow.method)}
        </Button>
      )}
      {props.rows.length < MAX_PAYMENT_ROWS && (
        <Button
          variant="outline"
          size="lg"
          onClick={() => props.onChange(addRow(props.rows))}
        >
          <HugeiconsIcon
            icon={Add01Icon}
            data-icon="inline-start"
            aria-hidden
          />
          Outra forma
        </Button>
      )}
    </div>
  )
}

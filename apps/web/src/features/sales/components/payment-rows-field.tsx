import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"

import { MoneyInput } from "@/components/form/money-input"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { formatAmount, formatBrl } from "@/utils/money"

import { MAX_PAYMENT_ROWS, paymentMethodLabel } from "../utils/payment-methods"
import {
  addRow,
  changeCardInstallments,
  changeMachine,
  changeRow,
  changeMethod,
  changeTerms,
  removeRow,
  rowMethods,
} from "../utils/payment-rows"
import {
  cardInstallmentsOf,
  fixedCharge,
  rowAmountCents,
  rowCents,
  rowCharge,
  rowsCents,
  type PaymentRow,
} from "../utils/sale-money"
import { CardInstallmentsField } from "./card-installments-field"
import {
  ChargedRow,
  OtherMachineToggle,
  type ChargeContext,
} from "./charge-row"
import { FiadoTermsField, type FiadoContext } from "./fiado-terms-field"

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
  /** The problem's element, for the fields it is about. */
  problemId: string
  disabled?: boolean
  /** Offers "Fiado" (a sale's payments only, one row at most). */
  fiado?: FiadoContext
  /** Offers InfinitePay on card rows (a sale's payments only). */
  charges?: ChargeContext
  /** Asks in how many times a credit card was made (a sale's payments only). */
  asksCardInstallments?: boolean
  onChange: (rows: PaymentRow[]) => void
}

/**
 * How the money moves: one method covering `targetCents` by default;
 * "Dividir pagamento" gives each method its own amount and says what's
 * still missing (or over), with "Completar com Pix" to fill the gap.
 * Shared by the sale's payments (with `fiado`: a fiado row asks for its
 * installments and shows the plan; with `asksCardInstallments`: a credit
 * card one asks in how many times; with `charges`: a card row can say
 * another card machine charged it, and one InfinitePay's app charged is
 * fixed) and a cancellation's refunds.
 *
 * @example <PaymentRowsField words={PAYMENT_ROWS_WORDS} rows={draft.payments} targetCents={total} problem={null} onChange={setRows} />
 */
export function PaymentRowsField(field: Omit<Props, "problemId">) {
  const props = { ...field, problemId: useId() }
  const charged = props.rows.some((row) => rowCharge(row) !== null)
  if (props.targetCents === 0 && !charged)
    return (
      <section className="flex flex-col gap-2">
        <h3 className="text-base font-medium">{props.words.legend}</h3>
        <p className="text-base text-muted-foreground">{props.words.nothing}</p>
      </section>
    )
  return props.rows.length === 1 && fixedCharge(props.rows[0]) === null ? (
    <SingleMethod {...props} />
  ) : (
    <SplitRows {...props} />
  )
}

function MethodSelect(props: Props & { id: string; index: number }) {
  const row = props.rows[props.index]
  const options = rowMethods(props.rows, props.index, props.fiado !== undefined)
  return (
    <ResponsiveSelect
      id={props.id}
      options={options}
      value={row?.method ?? null}
      placeholder="Escolha a forma"
      disabled={props.disabled}
      onValueChange={(value) => {
        const method = options.find((option) => option.value === value)?.value
        if (method)
          props.onChange(
            changeMethod(
              props.rows,
              props.index,
              method,
              props.fiado?.today ?? ""
            )
          )
      }}
    />
  )
}

/** The fiado row's installments, when this row is fiado. */
function RowTerms(props: Props & { index: number }) {
  const row = props.rows[props.index]
  if (!props.fiado || row?.method !== "fiado") return null
  return (
    <FiadoTermsField
      {...props.fiado}
      amountCents={rowAmountCents(props.rows, props.index, props.targetCents)}
      terms={row.installments}
      disabled={props.disabled}
      onChange={(change) =>
        props.onChange(changeTerms(props.rows, props.index, change))
      }
    />
  )
}

/** In how many times a credit card row is made, wherever it is charged. */
function RowCard(props: Props & { index: number }) {
  const count = cardInstallmentsOf(props.rows[props.index])
  if (!props.asksCardInstallments || count === null) return null
  return (
    <CardInstallmentsField
      value={count}
      // Before charging, the customer asks how much each one is.
      amountCents={
        props.charges?.offered
          ? rowAmountCents(props.rows, props.index, props.targetCents)
          : undefined
      }
      disabled={props.disabled}
      onChange={(next) =>
        props.onChange(changeCardInstallments(props.rows, props.index, next))
      }
    />
  )
}

/** Which card machine charges a card row, where InfinitePay's app can. */
function RowMachine(props: Props & { index: number }) {
  const { charges, index } = props
  const row = props.rows[index]
  if (!charges?.offered || !row) return null
  if (row.method !== "debit_card" && row.method !== "credit_card") return null
  const pressed = row.otherMachine === true
  if (props.disabled && !pressed) return null
  return (
    <OtherMachineToggle
      pressed={pressed}
      problem={charges.problem?.index === index ? charges.problem.text : null}
      disabled={props.disabled}
      onChange={(otherMachine) =>
        props.onChange(changeMachine(props.rows, index, otherMachine))
      }
    />
  )
}

/** The row as its charge left it, instead of the fields. */
function RowCharged(props: Props & { index: number; name: string }) {
  const row = props.rows[props.index]
  const charge = rowCharge(row)
  if (!row || !charge) return null
  return (
    <ChargedRow
      name={props.name}
      method={row.method}
      charge={charge}
      disabled={props.disabled}
      onRelease={() => props.charges?.onRelease(props.index)}
      onResolve={() => props.charges?.onResolve(props.index)}
    />
  )
}

/** Whether this row is one of those without a valid amount the problem is about. */
function lacksAmount(props: Props, row: PaymentRow): boolean {
  return props.problem !== null && !rowCharge(row) && rowCents(row) === 0
}

/**
 * What keeps the rows from going. It takes the focus after an attempt to
 * send (`useFocusFirstProblem`), unless a row's amount field, above it,
 * is what's missing.
 */
function RowsProblem({ problem, problemId }: Props) {
  if (!problem) return null
  return (
    <div data-problem tabIndex={-1} className="outline-none">
      <FieldError id={problemId}>{problem}</FieldError>
    </div>
  )
}

function SingleMethod(props: Props) {
  const id = useId()
  if (rowCharge(props.rows[0]))
    return <RowCharged {...props} index={0} name={props.words.legend} />
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{props.words.legend}</Label>
        <MethodSelect {...props} id={id} index={0} />
      </div>
      <RowTerms {...props} index={0} />
      <RowCard {...props} index={0} />
      <RowMachine {...props} index={0} />
      <RowsProblem {...props} />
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
        {summaryWords(props, missing)}
      </p>
      <RowsProblem {...props} />
      {!props.disabled && <SplitActions {...props} missing={missing} />}
    </FieldSet>
  )
}

/** Where the rows stand; a dead charge closes nothing, whatever it adds up to. */
function summaryWords(props: Props, missing: number): string {
  const dead = props.rows.some((row) => rowCharge(row) && !fixedCharge(row))
  if (dead) return "Falta resolver a cobrança que não valeu"
  return props.targetCents === 0 ? props.words.nothing : balanceWords(missing)
}

function balanceWords(missing: number): string {
  if (missing > 0) return `Falta ${formatBrl(missing)}`
  if (missing < 0) return `${formatBrl(-missing)} a mais`
  return "Valores fecham o total"
}

function SplitRow(props: Props & { row: PaymentRow; index: number }) {
  const id = useId()
  const name = `${props.words.legend} ${props.index + 1}`
  const noAmount = lacksAmount(props, props.row)
  if (rowCharge(props.row)) return <RowCharged {...props} name={name} />
  return (
    <fieldset className="flex flex-col gap-3 rounded-2xl border p-3">
      <legend className="sr-only">{name}</legend>
      {/* Phones: the method on its own line, or only its first letters fit. */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 basis-full flex-col gap-2 sm:flex-1 sm:basis-0">
          <Label htmlFor={`${id}-method`}>Forma</Label>
          <MethodSelect {...props} id={`${id}-method`} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:w-36 sm:flex-none">
          <Label htmlFor={`${id}-amount`}>Valor</Label>
          <MoneyInput
            id={`${id}-amount`}
            value={props.row.amount}
            aria-invalid={noAmount || undefined}
            aria-describedby={noAmount ? props.problemId : undefined}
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
      </div>
      <RowTerms {...props} />
      <RowCard {...props} />
      <RowMachine {...props} />
    </fieldset>
  )
}

/**
 * The row "Completar com Pix" fills: the last one without an amount, else
 * the last one; never one with a charge (what was charged can't change).
 */
function gapRow(rows: readonly PaymentRow[]): number {
  const blank = rows.findLastIndex(
    (row) => rowCharge(row) === null && rowCents(row) === 0
  )
  return blank === -1
    ? rows.findLastIndex((row) => rowCharge(row) === null)
    : blank
}

function SplitActions(props: Props & { missing: number }) {
  const target = gapRow(props.rows)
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

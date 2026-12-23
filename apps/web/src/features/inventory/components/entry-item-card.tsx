import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, type ReactNode } from "react"

import { MoneyInput } from "@/components/form/money-input"
import { Button } from "@/components/ui/button"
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
import { variantTitle } from "@/utils/variant-words"

import { MAX_ITEM_QUANTITY, type DraftItem } from "../utils/entry-draft"
import type { ItemProblems } from "../utils/entry-request"
import { QuantityStepper } from "./quantity-stepper"

type EntryItemCardProps = {
  item: DraftItem
  /** Shown once she asked to review (before that, typing isn't nagged). */
  problems: ItemProblems
  today: string
  onChange: (changes: Partial<Omit<DraftItem, "id" | "variant">>) => void
  onRemove: () => void
  onAnotherLot: () => void
}

function ItemField(props: {
  label: string
  error?: string
  hint?: string | null
  children: (a11y: {
    id: string
    "aria-invalid": boolean
    "aria-describedby"?: string
  }) => ReactNode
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

/**
 * One line of an entry as a shelf label: the variant on top, then lot,
 * expiry as month/year (with a warning when it's short or past, judged on
 * the month's last day), quantity and unit cost.
 *
 * @example <EntryItemCard item={item} problems={{}} today="2026-12-09" … />
 */
export function EntryItemCard(props: EntryItemCardProps) {
  const { item, problems } = props
  const title = variantTitle(item.variant)
  const expiry = parseMonthYear(item.expiry)
  const warning =
    expiry.ok && expiry.expiresOn
      ? entryExpiryWarning(expiry.expiresOn, props.today)
      : null
  return (
    <article
      aria-label={title}
      className="flex flex-col gap-4 rounded-xl border bg-card px-4 pt-3 pb-4 text-card-foreground"
    >
      <header className="flex min-h-11 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5 pt-2.5">
          <h3 className="text-base font-medium">{title}</h3>
          {item.variant.product.brand && (
            <p className="text-sm text-muted-foreground">
              {item.variant.product.brand.name}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Tirar ${title} da entrada`}
          onClick={props.onRemove}
        >
          <HugeiconsIcon icon={Delete02Icon} aria-hidden />
        </Button>
      </header>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ItemField label="Lote (opcional)" error={problems.lotCode}>
          {(a11y) => (
            <Input
              {...a11y}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={item.lotCode}
              onChange={(event) =>
                props.onChange({ lotCode: event.target.value })
              }
            />
          )}
        </ItemField>
        <ItemField
          label="Validade (mês/ano)"
          error={problems.expiry}
          hint={warning}
        >
          {(a11y) => (
            <Input
              {...a11y}
              inputMode="numeric"
              autoComplete="off"
              placeholder="MM/AA"
              value={item.expiry}
              onChange={(event) =>
                props.onChange({ expiry: typeMonthYear(event.target.value) })
              }
              onBlur={() => {
                const tidy = tidyMonthYear(item.expiry)
                if (tidy !== item.expiry) props.onChange({ expiry: tidy })
              }}
            />
          )}
        </ItemField>
        <ItemField label="Quantidade" error={problems.quantity}>
          {(a11y) => (
            <QuantityStepper
              {...a11y}
              value={item.quantity}
              min={1}
              max={MAX_ITEM_QUANTITY}
              subject={title}
              onChange={(quantity) => props.onChange({ quantity })}
            />
          )}
        </ItemField>
        <ItemField label="Custo por unidade" error={problems.cost}>
          {(a11y) => (
            <MoneyInput
              {...a11y}
              value={item.cost}
              onChange={(cost) => props.onChange({ cost })}
            />
          )}
        </ItemField>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={props.onAnotherLot}
      >
        <HugeiconsIcon
          icon={PlusSignIcon}
          data-icon="inline-start"
          aria-hidden
        />
        Outro lote deste produto
      </Button>
    </article>
  )
}

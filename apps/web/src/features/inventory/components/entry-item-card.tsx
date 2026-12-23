import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { variantTitle } from "@/utils/variant-words"

import type { DraftItem } from "../utils/entry-draft"
import type { ItemProblems } from "../utils/entry-request"
import {
  CostField,
  ExpiryField,
  LotField,
  QuantityField,
} from "./entry-line-fields"

type EntryItemCardProps = {
  item: DraftItem
  /** Shown once she asked to review (before that, typing isn't nagged). */
  problems: ItemProblems
  today: string
  onChange: (changes: Partial<Omit<DraftItem, "id" | "variant">>) => void
  onRemove: () => void
  onAnotherLot: () => void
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
        <LotField
          value={item.lotCode}
          error={problems.lotCode}
          onChange={(lotCode) => props.onChange({ lotCode })}
        />
        <ExpiryField
          value={item.expiry}
          error={problems.expiry}
          today={props.today}
          onChange={(expiry) => props.onChange({ expiry })}
        />
        <QuantityField
          value={item.quantity}
          error={problems.quantity}
          subject={title}
          onChange={(quantity) => props.onChange({ quantity })}
        />
        <CostField
          value={item.cost}
          error={problems.cost}
          onChange={(cost) => props.onChange({ cost })}
        />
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

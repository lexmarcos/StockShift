import type { ReactNode } from "react"

import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import type { Variant } from "@/types/api"
import { formatBrl } from "@/utils/money"

type VariantLabelProps = {
  variant: Variant
  /** The line on top: the variation's name, or nothing on a simple product. */
  title?: string
  pending?: boolean
  /** History, archive… */
  actions?: ReactNode
  /** Below the barcodes, on the same label: the price in each store. */
  footer?: ReactNode
}

/** "250 g" (no decimals: grams are whole). */
function weightText(grams: number | null): string | null {
  if (grams === null) return null
  return `${new Intl.NumberFormat("pt-BR").format(grams)} g`
}

/**
 * A variation as a shelf label, the app's motif: name and weight on top,
 * the price large, barcodes in mono at the bottom. An archived variation
 * says so in words and goes quiet.
 *
 * @example <VariantLabel variant={variant} title="100 ml" actions={menu} />
 */
export function VariantLabel({
  variant,
  title,
  pending,
  actions,
  footer,
}: VariantLabelProps) {
  const weight = weightText(variant.weight_grams ?? null)
  return (
    <article
      aria-label={title ?? "Preço"}
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card px-4 pt-3 pb-4 text-card-foreground",
        variant.archived && "border-dashed"
      )}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          {title && <h3 className="truncate text-base font-medium">{title}</h3>}
          {weight && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {weight}
            </span>
          )}
          {variant.archived && (
            <span className="text-sm font-medium">Arquivada</span>
          )}
          {pending && <Spinner className="size-4" />}
        </div>
        {actions}
      </div>
      <p
        className={cn(
          "text-3xl font-medium tracking-tight tabular-nums",
          variant.archived && "text-muted-foreground"
        )}
      >
        {formatBrl(variant.sale_price_cents)}
      </p>
      {variant.barcodes.length > 0 ? (
        <ul
          aria-label="Códigos de barras"
          className="flex flex-wrap gap-x-4 gap-y-1"
        >
          {variant.barcodes.map((code) => (
            <li
              key={code}
              className="font-mono text-sm text-muted-foreground tabular-nums"
            >
              {code}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Sem código de barras</p>
      )}
      {footer}
    </article>
  )
}

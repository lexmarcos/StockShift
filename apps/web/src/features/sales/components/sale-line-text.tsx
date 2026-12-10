import type { Lot, VariantRef } from "@/types/api"
import { companyToday, expiryText } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

/**
 * "Lote KA77 · Vence em 12 dias" for a sold or scanned unit; null when the
 * lot has neither.
 *
 * @example lotWords({ code: "KA77", expires_on: null }) // "Lote KA77"
 */
export function lotWords(lot: Pick<Lot, "code" | "expires_on">): string | null {
  const parts = [
    lot.code && `Lote ${lot.code}`,
    expiryText(lot.expires_on, companyToday()),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : null
}

/**
 * A unit as a sale lists it: product and variation, then its code and lot.
 *
 * @example <SaleLineText variant={line.variant} code={line.code} lot={line.lot} />
 */
export function SaleLineText(props: {
  variant: VariantRef
  code: string
  lot: Pick<Lot, "code" | "expires_on">
}) {
  const lot = lotWords(props.lot)
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="text-base font-medium">
        {variantTitle(props.variant)}
      </span>
      <span className="text-sm text-muted-foreground">
        <span className="font-mono tabular-nums">{props.code}</span>
        {lot && ` · ${lot}`}
      </span>
    </span>
  )
}

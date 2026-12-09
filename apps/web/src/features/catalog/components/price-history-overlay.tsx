import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"

import { useVariantPrices } from "../api/get-variant-prices"
import { formatBrl } from "../utils/money"

const WHEN = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
})

/**
 * "09/12/2026, 14:30" in the browser's time zone.
 *
 * @example formatChangedAt("2026-12-09T17:30:00Z")
 */
export function formatChangedAt(iso: string): string {
  return WHEN.format(new Date(iso))
}

function PriceHistory({ variantId }: { variantId: string }) {
  const history = useVariantPrices(variantId)
  if (history.isPending) return <ListSkeleton label="Carregando histórico" />
  if (history.isError)
    return (
      <ListFailure
        error={history.error}
        onRetry={() => void history.refetch()}
      />
    )
  return (
    <ol
      aria-label="Preços, do mais recente ao mais antigo"
      className="flex flex-col pb-4"
    >
      {history.data.map((change, index) => (
        <li
          key={`${change.changed_at}-${index}`}
          className="flex items-baseline justify-between gap-4 border-b py-3 last:border-b-0"
        >
          <span className="flex flex-col gap-0.5">
            <span className="text-sm text-muted-foreground">
              {formatChangedAt(change.changed_at)}
              {index === 0 && " · atual"}
            </span>
            <span className="text-sm text-muted-foreground">
              por {change.changed_by.display_name}
            </span>
          </span>
          <span className="text-base tabular-nums">
            {formatBrl(change.sale_price_cents)}
          </span>
        </li>
      ))}
    </ol>
  )
}

/**
 * Every sale price a variation (or a simple product) had, newest first,
 * with when and who.
 *
 * @example <PriceHistoryOverlay {...overlay} variantId={v.id} subject="Kaiak · 100 ml" />
 */
export function PriceHistoryOverlay({
  variantId,
  subject,
  ...overlay
}: OverlayTaskProps & { variantId: string; subject: string }) {
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Histórico de preço"
      description={subject}
      footer={
        <Button
          size="lg"
          variant="outline"
          onClick={() => overlay.onOpenChange(false)}
        >
          Fechar
        </Button>
      }
    >
      <PriceHistory variantId={variantId} />
    </ResponsiveOverlay>
  )
}

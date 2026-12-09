import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { formatBrl, parseBrlToCents } from "@/utils/money"

import type { DraftItem, EntryDraft } from "../utils/entry-draft"
import { draftUnitCount } from "../utils/entry-draft"
import { expiryText } from "../utils/expiry"
import { unitCount, variantTitle } from "../utils/variant-words"

function itemCost(item: DraftItem): number {
  const cost = parseBrlToCents(item.cost)
  return cost.ok ? cost.cents : 0
}

function lotLine(item: DraftItem, today: string): string | null {
  const parts = [
    item.lotCode.trim() && `Lote ${item.lotCode.trim()}`,
    expiryText(item.expiresOn || null, today),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : null
}

/**
 * The entry before it's recorded: store, each line with its lot and
 * expiry, units and cost, and the totals.
 *
 * @example <EntryReview draft={draft} storeName="Natal" today={today} … />
 */
export function EntryReview(props: {
  draft: EntryDraft
  storeName: string
  today: string
  error: string | null
  onEdit: () => void
}) {
  const { draft } = props
  const total = draft.items.reduce(
    (sum, item) => sum + itemCost(item) * item.quantity,
    0
  )
  return (
    <div className="flex flex-col gap-6">
      {draft.uncertain && (
        <Alert>
          <HugeiconsIcon icon={Alert02Icon} aria-hidden />
          <AlertTitle>
            Não deu para confirmar se a entrada foi registrada
          </AlertTitle>
          <AlertDescription>
            Confira a internet e toque em “Tentar de novo”. Se ela já entrou,
            não vai entrar duas vezes.
          </AlertDescription>
        </Alert>
      )}
      {props.error && <ErrorAlert message={props.error} />}
      <p className="text-base">
        <span className="text-muted-foreground">Loja: </span>
        {props.storeName}
      </p>
      <ul
        aria-label="Itens da entrada"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {draft.items.map((item) => {
          const lot = lotLine(item, props.today)
          return (
            <li
              key={item.id}
              className="flex items-start justify-between gap-4 border-b px-4 py-3 last:border-b-0"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-base font-medium">
                  {variantTitle(item.variant)}
                </span>
                {lot && (
                  <span className="text-sm text-muted-foreground">{lot}</span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                <span className="text-base tabular-nums">
                  {item.quantity} un.
                </span>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {formatBrl(itemCost(item))} cada
                </span>
              </div>
            </li>
          )
        })}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-base">
        <dt className="text-muted-foreground">Unidades</dt>
        <dd className="text-right tabular-nums">
          {unitCount(draftUnitCount(draft))}
        </dd>
        <dt className="text-muted-foreground">Custo total</dt>
        <dd className="text-right tabular-nums">{formatBrl(total)}</dd>
      </dl>
      {!draft.uncertain && (
        <Button variant="outline" size="lg" onClick={props.onEdit}>
          Voltar e editar
        </Button>
      )}
    </div>
  )
}

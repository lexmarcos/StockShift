import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ProblemAlert } from "@/components/feedback/problem-alert"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { earlierRecordId } from "@/lib/sent-request"
import { expiryMonthText, parseMonthYear } from "@/utils/expiry-month"
import { formatBrl, parseBrlToCents } from "@/utils/money"
import { unitCount, variantTitle } from "@/utils/variant-words"

import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import type { DraftItem, EntryDraft } from "../utils/entry-draft"
import { draftUnitCount } from "../utils/entry-draft"

function itemCost(item: DraftItem): number {
  const cost = parseBrlToCents(item.cost)
  return cost.ok ? cost.cents : 0
}

function lotLine(item: DraftItem, today: string): string | null {
  const expiry = parseMonthYear(item.expiry)
  const parts = [
    item.lotCode.trim() && `Lote ${item.lotCode.trim()}`,
    expiry.ok && expiryMonthText(expiry.expiresOn, today),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : null
}

/** Codes read that aren't lines: they stay in the draft for the next entry. */
function LeftOutNote({ draft }: { draft: EntryDraft }) {
  const count = draft.missedCodes.length
  if (count === 0) return null
  return (
    <Alert>
      <HugeiconsIcon icon={Alert02Icon} aria-hidden />
      <AlertTitle>
        {count === 1
          ? "1 código lido fica de fora"
          : `${count} códigos lidos ficam de fora`}
      </AlertTitle>
      <AlertDescription>
        Sem cadastro ou sem resposta, não entram nesta entrada. Ficam guardados
        para a próxima.
      </AlertDescription>
    </Alert>
  )
}

/** What the last send left to say; an earlier entry has its own notice. */
function SendFailure(props: { draft: EntryDraft; error: unknown }) {
  if (props.draft.uncertain)
    return (
      <Alert data-problem tabIndex={-1} className="outline-none">
        <HugeiconsIcon icon={Alert02Icon} aria-hidden />
        <AlertTitle>
          Não deu para confirmar se a entrada foi registrada
        </AlertTitle>
        <AlertDescription>
          Confira a internet e toque em “Tentar de novo”. Se ela já entrou, não
          vai entrar duas vezes.
        </AlertDescription>
      </Alert>
    )
  if (!props.error || earlierRecordId(props.error, "entry") !== null)
    return null
  return <ProblemAlert message={inventoryErrorMessage(props.error)} />
}

/**
 * The entry before it's recorded: store, whether it was already owned, each line with its lot and
 * expiry, units and cost, and the totals.
 *
 * @example <EntryReview draft={draft} storeName="Natal" today={today} … />
 */
export function EntryReview(props: {
  draft: EntryDraft
  storeName: string
  today: string
  /** The entry is on its way. */
  pending: boolean
  /** What the last send from this screen ended in. */
  error: unknown
  onEdit: () => void
}) {
  const { draft } = props
  const total = draft.items.reduce(
    (sum, item) => sum + itemCost(item) * item.quantity,
    0
  )
  return (
    <div className="flex flex-col gap-6">
      {!props.pending && <SendFailure draft={draft} error={props.error} />}
      <LeftOutNote draft={draft} />
      <p className="text-base">
        <span className="text-muted-foreground">Loja: </span>
        {props.storeName}
      </p>
      {draft.kind === "opening" && (
        <p className="text-base">
          <span className="text-muted-foreground">Tipo: </span>
          Estoque que eu já tinha, não conta como compra do mês
        </p>
      )}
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

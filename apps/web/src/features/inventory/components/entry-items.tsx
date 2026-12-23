import { Alert02Icon, Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { randomUuid } from "@/utils/random-uuid"

import type { CatalogLookup } from "../catalog-lookup"
import {
  addLotLine,
  MAX_ENTRY_ITEMS,
  removeItem,
  updateItem,
  type EntryDraft,
} from "../utils/entry-draft"
import { forgetMissedCode } from "../utils/entry-missed-codes"
import { itemProblems } from "../utils/entry-request"
import { EntryItemCard } from "./entry-item-card"
import { ENTRY_FULL_MESSAGE } from "./entry-scanner"
import { MissedCodesSection } from "./missed-codes-section"

/** 100 lines: the API's limit, said before she scans or searches more. */
function FullNotice({ draft }: { draft: EntryDraft }) {
  if (draft.items.length < MAX_ENTRY_ITEMS) return null
  return (
    <Alert>
      <HugeiconsIcon icon={Alert02Icon} aria-hidden />
      <AlertTitle>Entrada cheia</AlertTitle>
      <AlertDescription>{ENTRY_FULL_MESSAGE}</AlertDescription>
    </Alert>
  )
}

/**
 * The codes read that aren't lines ("Sem cadastro", "Não deu para
 * buscar"), first: they are the products still on the table, matched by
 * their last digits; then the entry's lines and the search by name. "Escanear" is pinned at
 * the bottom with "Revisar entrada" (the screen's actions).
 *
 * @example <EntryItems draft={draft} change={change} checked={false} … />
 */
export function EntryItems(props: {
  draft: EntryDraft
  change: (edit: (draft: EntryDraft) => EntryDraft) => void
  checked: boolean
  today: string
  catalog: CatalogLookup
  retrying: ReadonlySet<string>
  onRetry: (code: string) => void
  onSearch: () => void
  onDiscard: () => void
}) {
  const { draft, change } = props
  const empty = draft.items.length === 0 && draft.missedCodes.length === 0
  return (
    <section aria-labelledby="entry-items" className="flex flex-col gap-4">
      <h2 id="entry-items" className="text-lg font-medium">
        Itens
      </h2>
      <FullNotice draft={draft} />
      <MissedCodesSection
        draft={draft}
        catalog={props.catalog}
        retrying={props.retrying}
        onRetry={props.onRetry}
        onForget={(code) => change((d) => forgetMissedCode(d, code))}
      />
      {draft.items.length === 0 && (
        <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
          Escaneie o código de barras de cada produto, ou busque pelo nome. Um
          produto lido de novo conta mais uma unidade.
        </p>
      )}
      {draft.items.map((item) => (
        <EntryItemCard
          key={item.id}
          item={item}
          today={props.today}
          problems={props.checked ? itemProblems(item) : {}}
          onChange={(changes) => change((d) => updateItem(d, item.id, changes))}
          onRemove={() => change((d) => removeItem(d, item.id))}
          onAnotherLot={() =>
            change((d) => addLotLine(d, item.id, randomUuid()))
          }
        />
      ))}
      <Button variant="outline" size="lg" onClick={props.onSearch}>
        <HugeiconsIcon
          icon={Search01Icon}
          data-icon="inline-start"
          aria-hidden
        />
        Buscar produto
      </Button>
      {!empty && (
        <Button
          variant="ghost"
          className="self-start"
          onClick={props.onDiscard}
        >
          Descartar entrada
        </Button>
      )}
    </section>
  )
}

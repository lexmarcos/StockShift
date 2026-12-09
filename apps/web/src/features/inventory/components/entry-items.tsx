import {
  Alert02Icon,
  BarcodeScanIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api-error-message"

import type { CatalogLookup } from "../catalog-lookup"
import {
  addLotLine,
  removeItem,
  updateItem,
  type EntryDraft,
} from "../utils/entry-draft"
import { itemProblems } from "../utils/entry-request"
import { randomUuid } from "../utils/random-uuid"
import { EntryItemCard } from "./entry-item-card"

export type ScanMiss = { code: string; error?: unknown }

/** A code the scanner read that no product has (or that couldn't be looked up). */
function MissNotice({
  miss,
  catalog,
}: {
  miss: ScanMiss
  catalog: CatalogLookup
}) {
  if (miss.error !== undefined)
    return (
      <Alert variant="destructive">
        <HugeiconsIcon icon={Alert02Icon} aria-hidden />
        <AlertTitle>Não deu para buscar o código {miss.code}</AlertTitle>
        <AlertDescription>{apiErrorMessage(miss.error)}</AlertDescription>
      </Alert>
    )
  const href = catalog.newProductHref(miss.code)
  return (
    <Alert>
      <HugeiconsIcon icon={Alert02Icon} aria-hidden />
      <AlertTitle>Nenhum produto com o código {miss.code}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        {href
          ? "Cadastre o produto e volte: esta entrada fica guardada aqui."
          : "Peça a quem cadastra produtos para incluir este. A entrada fica guardada aqui."}
        {href && (
          <Link to={href} className={buttonVariants({ variant: "outline" })}>
            Cadastrar produto
          </Link>
        )}
      </AlertDescription>
    </Alert>
  )
}

/**
 * The entry's lines and the ways to add one: scanning (first, it's the
 * fastest with the order in hand) or searching by name.
 *
 * @example <EntryItems draft={draft} change={change} checked={false} … />
 */
export function EntryItems(props: {
  draft: EntryDraft
  change: (edit: (draft: EntryDraft) => EntryDraft) => void
  checked: boolean
  today: string
  miss: ScanMiss | null
  catalog: CatalogLookup
  onScan: () => void
  onSearch: () => void
  onDiscard: () => void
}) {
  const { draft, change } = props
  return (
    <section aria-labelledby="entry-items" className="flex flex-col gap-4">
      <h2 id="entry-items" className="text-lg font-medium">
        Itens
      </h2>
      {props.miss && <MissNotice miss={props.miss} catalog={props.catalog} />}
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
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" size="lg" onClick={props.onScan}>
          <HugeiconsIcon
            icon={BarcodeScanIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Escanear
        </Button>
        <Button variant="outline" size="lg" onClick={props.onSearch}>
          <HugeiconsIcon
            icon={Search01Icon}
            data-icon="inline-start"
            aria-hidden
          />
          Buscar produto
        </Button>
      </div>
      {draft.items.length > 0 && (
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

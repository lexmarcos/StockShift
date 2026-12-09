import type { ReactNode } from "react"
import { Link } from "react-router"

import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { formatBrl } from "@/utils/money"

import { useEntry } from "../api/get-entry"
import type { Entry, EntryItem } from "../types"
import { formatMoment } from "../utils/dates"
import { draftUnitCount } from "../utils/entry-draft"
import { companyToday, expiryText } from "../utils/expiry"
import { entryLabels, type LabelItem } from "../utils/labels"
import { unitCount, variantTitle } from "../utils/variant-words"
import { QueryPage } from "./query-page"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/** What prints the labels; `app/routes` plugs it in (the LABELS SLOT). */
export type RenderPrintLabels = (labels: LabelItem[]) => ReactNode

function ItemRow({ item, today }: { item: EntryItem; today: string }) {
  const lot = [
    item.lot.code && `Lote ${item.lot.code}`,
    expiryText(item.lot.expires_on, today),
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <li className="flex flex-col gap-3 border-b px-4 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-base font-medium">
            {variantTitle(item.variant)}
          </span>
          {lot && <span className="text-sm text-muted-foreground">{lot}</span>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base tabular-nums">{item.quantity} un.</span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {formatBrl(item.unit_cost_cents)} cada
          </span>
        </div>
      </div>
      <ul
        aria-label={`Etiquetas de ${variantTitle(item.variant)}`}
        className="flex flex-wrap gap-x-4 gap-y-1"
      >
        {item.unit_codes.map((code) => (
          <li key={code}>
            <Link
              to={paths.stock.unit.getHref(code)}
              className="font-mono text-sm text-link tabular-nums underline-offset-4 hover:underline"
            >
              {code}
            </Link>
          </li>
        ))}
      </ul>
    </li>
  )
}

function EntryContent(props: {
  entry: Entry
  renderPrintLabels: RenderPrintLabels
}) {
  const { entry } = props
  const today = companyToday()
  return (
    <Page
      title="Entrada"
      description={`${entry.store.name} · ${unitCount(draftUnitCount(entry))}`}
      back={BACK}
      primaryAction={props.renderPrintLabels(entryLabels(entry))}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-base">
        <dt className="text-muted-foreground">Loja</dt>
        <dd>{entry.store.name}</dd>
        <dt className="text-muted-foreground">Quando</dt>
        <dd className="tabular-nums">{formatMoment(entry.created_at)}</dd>
        <dt className="text-muted-foreground">Por</dt>
        <dd>{entry.created_by.display_name}</dd>
        {entry.note && (
          <>
            <dt className="text-muted-foreground">Observação</dt>
            <dd>{entry.note}</dd>
          </>
        )}
      </dl>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Itens</h2>
        <ul
          aria-label="Itens da entrada"
          className="flex flex-col overflow-hidden rounded-2xl border"
        >
          {entry.items.map((item) => (
            <ItemRow
              key={`${item.variant.id}-${item.lot.id}`}
              item={item}
              today={today}
            />
          ))}
        </ul>
      </section>
    </Page>
  )
}

/**
 * A recorded entry: store, when, who, each line with its unit codes, and
 * "Imprimir etiquetas" (right after recording, and any time later to
 * reprint).
 *
 * @example <EntryDetailScreen entryId={id} renderPrintLabels={(labels) => <PrintLabels labels={labels} />} />
 */
export function EntryDetailScreen(props: {
  entryId: string
  renderPrintLabels: RenderPrintLabels
}) {
  return (
    <QueryPage query={useEntry(props.entryId)} title="Entrada" back={BACK}>
      {(entry) => (
        <EntryContent
          entry={entry}
          renderPrintLabels={props.renderPrintLabels}
        />
      )}
    </QueryPage>
  )
}

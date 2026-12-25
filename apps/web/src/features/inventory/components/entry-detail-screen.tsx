import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import {
  PrintLabelsButton,
  PrintLabelsTask,
  type PrintableLabel,
} from "@/components/labels/print-labels"
import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { Entry, EntryItemView } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { companyToday } from "@/utils/expiry"
import { expiryMonthText } from "@/utils/expiry-month"
import { formatBrl } from "@/utils/money"
import { unitCount, variantTitle } from "@/utils/variant-words"

import { useEntry } from "../api/get-entry"
import { useRollLabelSetting } from "../hooks/use-roll-label-setting"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { draftUnitCount } from "../utils/entry-draft"
import { entryLabels, labelsFileName } from "../utils/labels"
import { entryKindText } from "../utils/stock-words"

const BACK = { to: paths.stock.entries.getHref(), label: "Entradas" }

type PrintTask = { labels: PrintableLabel[]; fileName: string }

/** "Imprimir 2 etiquetas" for one line: she sticks them as they come out. */
function LinePrintButton(props: { item: EntryItemView; onPrint: () => void }) {
  const count = props.item.unit_codes.length
  const words =
    count === 1 ? "Imprimir 1 etiqueta" : `Imprimir ${count} etiquetas`
  return (
    <div>
      <PrintLabelsButton
        variant="outline"
        label={words}
        aria-label={`${words} de ${variantTitle(props.item.variant)}`}
        disabled={count === 0}
        onClick={props.onPrint}
      />
    </div>
  )
}

function ItemRow({
  item,
  today,
  onPrint,
}: {
  item: EntryItemView
  today: string
  /** Absent when the entry has one line ("Imprimir etiquetas" is that line). */
  onPrint?: () => void
}) {
  const lot = [
    item.lot.code && `Lote ${item.lot.code}`,
    expiryMonthText(item.lot.expires_on, today),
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
          {item.unit_cost_cents !== null && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {formatBrl(item.unit_cost_cents)} cada
            </span>
          )}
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
      {onPrint && <LinePrintButton item={item} onPrint={onPrint} />}
    </li>
  )
}

function EntryContent({
  entry,
  printNow,
}: {
  entry: Entry
  printNow: boolean
}) {
  const today = companyToday()
  const fileName = labelsFileName(entry)
  const all: PrintTask = { labels: entryLabels(entry), fileName }
  // One overlay for every print button; right after recording it opens by itself.
  const { task, key, start, overlay } = useOverlayTask<PrintTask>(
    printNow && all.labels.length > 0 ? all : null
  )
  const perLine = entry.items.length > 1
  const rollSetting = useRollLabelSetting()
  return (
    <Page
      title="Entrada"
      description={`${entry.store.name} · ${unitCount(draftUnitCount(entry))}`}
      back={BACK}
      primaryAction={
        <PrintLabelsButton
          disabled={all.labels.length === 0}
          onClick={() => start(all)}
        />
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-base">
        <dt className="text-muted-foreground">Loja</dt>
        <dd>{entry.store.name}</dd>
        <dt className="text-muted-foreground">Tipo</dt>
        <dd>{entryKindText(entry.kind)}</dd>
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
              onPrint={
                perLine
                  ? () =>
                      start({
                        labels: entryLabels({ items: [item] }),
                        fileName,
                      })
                  : undefined
              }
            />
          ))}
        </ul>
      </section>
      {task && (
        <PrintLabelsTask
          key={key}
          {...overlay}
          labels={task.labels}
          fileName={task.fileName}
          rollSetting={rollSetting}
        />
      )}
    </Page>
  )
}

/**
 * A recorded entry: store, kind, when, who, each line with its unit codes, and
 * "Imprimir etiquetas" (any time, to reprint), plus one per line when
 * there are several; labels print in the order the codes are listed.
 * `printNow` (right after "Registrar entrada") opens the overlay at once.
 *
 * @example <EntryDetailScreen entryId={id} printNow={false} />
 */
export function EntryDetailScreen({
  entryId,
  printNow = false,
}: {
  entryId: string
  printNow?: boolean
}) {
  return (
    <QueryPage
      describe={inventoryErrorMessage}
      query={useEntry(entryId)}
      title="Entrada"
      back={BACK}
    >
      {(entry) => <EntryContent entry={entry} printNow={printNow} />}
    </QueryPage>
  )
}

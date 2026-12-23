import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { apiErrorMessage } from "@/lib/api-error-message"
import type { ScanFormat } from "@/lib/barcode-decoder"
import { unitCount, variantTitle } from "@/utils/variant-words"

import type { LastEntryRead } from "../hooks/use-entry-scans"
import {
  draftUnitCount,
  MAX_ENTRY_ITEMS,
  MAX_ITEM_QUANTITY,
  variantUnits,
  type EntryDraft,
} from "../utils/entry-draft"

/** Manufacturer barcodes only: QR codes are our own labels, not products. */
export const PRODUCT_BARCODE_FORMATS: readonly ScanFormat[] = [
  "ean_13",
  "ean_8",
  "upc_a",
]

/** The entry can't take another product: said, never dropped in silence. */
export const ENTRY_FULL_MESSAGE = `A entrada chegou a ${MAX_ENTRY_ITEMS} itens, o máximo. Registre esta e dê outra entrada para o resto.`

/** What the last read did, as the line under the camera says it. */
function lastReadWords(
  draft: EntryDraft,
  last: LastEntryRead
): { verdict?: string; notice?: string } {
  if (last.kind === "unknown")
    return { notice: `Sem cadastro: ${last.code} — separe este item` }
  if (last.kind === "failed")
    return {
      notice: `Não deu para buscar ${last.code}: ${apiErrorMessage(last.error)} O código fica na entrada para buscar de novo.`,
    }
  const units = variantUnits(draft, last.variant.id)
  if (units === 0) return { notice: ENTRY_FULL_MESSAGE }
  const full = draft.items.some(
    (item) =>
      item.variant.id === last.variant.id && item.quantity >= MAX_ITEM_QUANTITY
  )
  const limit = full ? ` (máximo de ${MAX_ITEM_QUANTITY} por item)` : ""
  return { verdict: `${variantTitle(last.variant)}: ${units} un.${limit}` }
}

/** "14 unidades na entrada · 2 sem cadastro". */
function entryTally(draft: EntryDraft): string {
  const missed = draft.missedCodes.filter((m) => !m.lookupFailed).length
  const tally = `${unitCount(draftUnitCount(draft))} na entrada`
  return missed > 0 ? `${tally} · ${missed} sem cadastro` : tally
}

/**
 * The entry's scanner: stays open while she scans the order item by item
 * (the scanner reports a code again after it left the view for 2 s, so
 * scanning each item of a box counts the box). Under the camera: the
 * running tally and what the last read did (a code no product has says
 * to set the item aside, and scanning goes on).
 *
 * @example <EntryScanner open={open} draft={draft} last={scans.last} onRead={scans.read} onClose={close} />
 */
export function EntryScanner(props: {
  open: boolean
  draft: EntryDraft
  last: LastEntryRead | null
  onRead: (code: string) => void
  onClose: () => void
}) {
  const words = props.last ? lastReadWords(props.draft, props.last) : {}
  return (
    <BarcodeScanner
      open={props.open}
      title="Escanear produtos"
      formats={PRODUCT_BARCODE_FORMATS}
      onClose={props.onClose}
      onDetected={({ value }) => props.onRead(value)}
      feedback={
        <ScanTally verdict={words.verdict} notice={words.notice}>
          {entryTally(props.draft)}
        </ScanTally>
      }
    />
  )
}

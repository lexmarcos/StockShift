import { Link } from "react-router"

import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import {
  accepted,
  refused,
  type ReadOutcome,
  type ReadVerdict,
} from "@/components/scanner/read-verdict"
import { ScanTally } from "@/components/scanner/scan-tally"
import { buttonVariants } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api-error-message"
import type { ScanFormat } from "@/lib/barcode-decoder"
import { unitCount, variantTitle } from "@/utils/variant-words"

import type { CatalogLookup } from "../catalog-lookup"
import type { LastEntryRead } from "../hooks/use-entry-scans"
import {
  draftUnitCount,
  MAX_ENTRY_ITEMS,
  MAX_ITEM_QUANTITY,
  variantUnits,
  type EntryDraft,
} from "../utils/entry-draft"
import { RESUME_SCANNING_STATE } from "../utils/entry-scan-state"

/** Manufacturer barcodes only: QR codes are our own labels, not products. */
export const PRODUCT_BARCODE_FORMATS: readonly ScanFormat[] = [
  "ean_13",
  "ean_8",
  "upc_a",
]

/** The entry can't take another product: said, never dropped in silence. */
export const ENTRY_FULL_MESSAGE = `A entrada chegou a ${MAX_ENTRY_ITEMS} itens, o máximo. Registre esta e dê outra entrada para o resto.`

/** What the last read did, as the line under the camera says it. */
function lastReadWords(draft: EntryDraft, last: LastEntryRead): ReadOutcome {
  if (last.kind === "unknown")
    return refused(`Sem cadastro: ${last.code} — separe este item`)
  if (last.kind === "failed")
    return refused(
      `Não deu para buscar ${last.code}: ${apiErrorMessage(last.error)} O código fica na entrada para buscar de novo.`
    )
  const units = variantUnits(draft, last.variant.id)
  if (units === 0) return refused(ENTRY_FULL_MESSAGE)
  const full = draft.items.some(
    (item) =>
      item.variant.id === last.variant.id && item.quantity >= MAX_ITEM_QUANTITY
  )
  const limit = full ? ` (máximo de ${MAX_ITEM_QUANTITY} por item)` : ""
  return accepted(`${variantTitle(last.variant)}: ${units} un.${limit}`)
}

/**
 * "Cadastrar agora" under the camera for a code no product has: she holds
 * the product right then. Saving comes back to the entry with the scanner
 * open again (`RESUME_SCANNING_STATE`). Nothing without `catalog.manage`.
 */
function RegisterNow(props: { catalog: CatalogLookup; code: string }) {
  const href = props.catalog.newProductHref(props.code)
  if (!href) return null
  return (
    <Link
      to={href}
      state={RESUME_SCANNING_STATE}
      className={buttonVariants({ variant: "outline" })}
    >
      Cadastrar agora
    </Link>
  )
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
 * to set the item aside and offers "Cadastrar agora"; scanning goes on).
 *
 * @example <EntryScanner open={open} draft={draft} catalog={catalog} last={scans.last} onRead={scans.read} onClose={close} />
 */
export function EntryScanner(props: {
  open: boolean
  draft: EntryDraft
  catalog: CatalogLookup
  last: LastEntryRead | null
  onRead: (code: string) => Promise<ReadVerdict>
  onClose: () => void
}) {
  return (
    <BarcodeScanner
      open={props.open}
      title="Escanear produtos"
      formats={PRODUCT_BARCODE_FORMATS}
      onClose={props.onClose}
      onDetected={({ value }) => props.onRead(value)}
      feedback={
        <ScanTally
          last={props.last && lastReadWords(props.draft, props.last)}
          action={
            props.last?.kind === "unknown" && (
              <RegisterNow catalog={props.catalog} code={props.last.code} />
            )
          }
        >
          {entryTally(props.draft)}
        </ScanTally>
      }
    />
  )
}

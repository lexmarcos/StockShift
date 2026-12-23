import type { PrintableLabel } from "@/components/labels/print-labels"
import type { Entry, UnitDetail } from "@/types/api"
import { companyToday } from "@/utils/expiry"

/**
 * Every unit of an entry as a label for `PrintLabels`, in the entry's order
 * (within a line, the API sorts the codes). `pairGroup` is the line: two
 * per roll label pairs units of one line only.
 *
 * @example entryLabels(entry) // [{ code: "7K3QX9M", productName: "Kaiak", …, pairGroup: "line-0" }, …]
 */
export function entryLabels(entry: Pick<Entry, "items">): PrintableLabel[] {
  return entry.items.flatMap((item, line) =>
    item.unit_codes.map((code) => ({
      code,
      productName: item.variant.product.name,
      variantLabel: item.variant.label ?? null,
      lotCode: item.lot.code ?? null,
      expiresOn: item.lot.expires_on ?? null,
      pairGroup: `line-${line}`,
    }))
  )
}

/**
 * One unit's label (a reprint from its page).
 *
 * @example unitLabel(unit) // { code: "7K3QX9M", productName: "Kaiak", variantLabel: "25 ml", … }
 */
export function unitLabel(
  unit: Pick<UnitDetail, "code" | "variant" | "lot">
): PrintableLabel {
  return {
    code: unit.code,
    productName: unit.variant.product.name,
    variantLabel: unit.variant.label ?? null,
    lotCode: unit.lot.code ?? null,
    expiresOn: unit.lot.expires_on ?? null,
  }
}

/**
 * Router state for the entry's page right after "Registrar entrada": it
 * opens the label overlay once (the route clears it, so a reload or a later
 * visit doesn't).
 */
export const PRINT_NOW_STATE = { printNow: true } as const

/** @example wantsPrintNow(location.state) // true right after recording */
export function wantsPrintNow(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    "printNow" in state &&
    state.printNow === true
  )
}

/**
 * The PDF's name: the day (the company's, not UTC: an evening entry in
 * Natal is already tomorrow in UTC) and the store, so a reprint is easy to
 * find.
 *
 * @example labelsFileName({ created_at: "2026-12-10T01:00:00Z", store: { name: "Janduís" } }) // "etiquetas-2026-12-09-janduis"
 */
export function labelsFileName(
  entry: Pick<Entry, "created_at" | "store">
): string {
  const store = entry.store.name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  return `etiquetas-${companyToday(new Date(entry.created_at))}-${store}`
}

import type { PrintableLabel } from "@/components/labels/print-labels"
import type { Entry } from "@/types/api"

/**
 * Every unit of an entry as a label for `PrintLabels`, in the entry's order
 * (within a line, the API sorts the codes).
 *
 * @example entryLabels(entry) // [{ code: "7K3QX9M", productName: "Kaiak", … }, …]
 */
export function entryLabels(entry: Pick<Entry, "items">): PrintableLabel[] {
  return entry.items.flatMap((item) =>
    item.unit_codes.map((code) => ({
      code,
      productName: item.variant.product.name,
      variantLabel: item.variant.label ?? null,
      lotCode: item.lot.code ?? null,
      expiresOn: item.lot.expires_on ?? null,
    }))
  )
}

/**
 * The PDF's name: the day and the store, so a reprint is easy to find.
 *
 * @example labelsFileName({ created_at: "2026-12-09T15:00:00Z", store: { name: "Janduís" } }) // "etiquetas-2026-12-09-janduis"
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
  return `etiquetas-${entry.created_at.slice(0, 10)}-${store}`
}

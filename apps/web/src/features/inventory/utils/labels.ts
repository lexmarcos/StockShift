import type { Entry } from "../types"

/**
 * One QR label to print: what the LABELS SLOT receives (see
 * `app/routes/inventory/labels-slot.tsx`). The QR carries `SS1:` + `code`.
 */
export type LabelItem = {
  code: string
  productName: string
  /** Null on a simple product. */
  variantLabel: string | null
  lotCode: string | null
  /** `YYYY-MM-DD`, or null. */
  expiresOn: string | null
}

/**
 * Every unit of an entry as a label, in the entry's order.
 *
 * @example entryLabels(entry) // [{ code: "7K3QX9A", productName: "Kaiak", … }, …]
 */
export function entryLabels(entry: Pick<Entry, "items">): LabelItem[] {
  return entry.items.flatMap((item) =>
    item.unit_codes.map((code) => ({
      code,
      productName: item.variant.product.name,
      variantLabel: item.variant.label,
      lotCode: item.lot.code,
      expiresOn: item.lot.expires_on,
    }))
  )
}

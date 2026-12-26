import { z } from "zod"

import { gtin14, normalizeBarcode } from "@/utils/gtin"

import { NET_CONTENT_UNITS } from "./net-content"
import {
  emptyProductForm,
  newVariantKey,
  type ProductFormValues,
} from "./product-form"

// "Produto novo" in the entry: the full product form, kept on the device
// while half-typed, and which of its variations the entry's line is of.

/**
 * The form as kept on the device: its shape only. What she typed may still
 * be wrong (a price mid-way), so the form's rules don't apply here.
 */
export const keptProductFormSchema: z.ZodType<ProductFormValues> = z.object({
  name: z.string(),
  brandId: z.string().nullable(),
  categoryId: z.string().nullable(),
  tags: z.array(z.string()),
  description: z.string(),
  hasVariants: z.boolean(),
  variants: z
    .array(
      z.object({
        key: z.string(),
        id: z.string().optional(),
        label: z.string(),
        price: z.string(),
        netContent: z.string(),
        netContentUnit: z.enum(NET_CONTENT_UNITS),
        barcodes: z.array(z.object({ value: z.string() })),
      })
    )
    .min(1),
})

/**
 * The form a registration from the entry opens with: as she left it
 * (`kept`), else with the barcode read, or the name searched.
 *
 * @example entryProductForm({ code: "7891000315507", name: "" }, null)
 */
export function entryProductForm(
  origin: { code: string | null; name: string },
  kept: ProductFormValues | null
): ProductFormValues {
  if (!kept)
    return { ...emptyProductForm(origin.code ?? undefined), name: origin.name }
  // Keys count up from zero on every load: the kept ones could repeat.
  const variants = kept.variants.map((v) => ({ ...v, key: newVariantKey() }))
  return { ...kept, variants }
}

type BarcodeRow = Pick<ProductFormValues["variants"][number], "barcodes">

/** Whether two spellings are one barcode (GTIN-14 identity, like the API). */
function sameBarcode(a: string, b: string): boolean {
  return gtin14(normalizeBarcode(a)) === gtin14(normalizeBarcode(b))
}

/**
 * The variation the entry's line is of: the one with the barcode read
 * (`byCode`), else the first.
 *
 * @example entryVariation(form.getValues().variants, "7891000315507") // { index: 1, byCode: true }
 */
export function entryVariation(
  variants: readonly BarcodeRow[],
  code: string | null
): { index: number; byCode: boolean } {
  const index =
    code === null
      ? -1
      : variants.findIndex(({ barcodes }) =>
          barcodes.some(({ value }) => sameBarcode(value, code))
        )
  return { index: Math.max(index, 0), byCode: index >= 0 }
}

/**
 * Whether the barcode another product took is the one she read: only then
 * is that product the item in her hand. Another row's is that field's error.
 *
 * @example isCodeRead("036000291452", "0036000291452") // true
 */
export function isCodeRead(taken: string, code: string | null): boolean {
  return code !== null && sameBarcode(taken, code)
}

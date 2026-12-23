import { z } from "zod"

import type { HintField } from "./photo-reading-fill"
import { emptyProductForm, type ProductFormValues } from "./product-form"

// "Produto novo" in the entry: the few fields a product needs to be sold,
// kept in the product form's own shape (`ProductFormValues`) so the save,
// its request and its error placement are the full form's. "Tamanho ou
// cor" is the only variant row's label: filled = one labelled variation,
// empty = a simple product (`hasVariants` follows it).

/** The fields the page shows, which are all a photo reading may fill. */
export const ENTRY_PRODUCT_FIELDS: readonly HintField[] = [
  "name",
  "brandId",
  "categoryId",
  "label",
]

/** What she typed, as kept on the device between reloads. */
export type EntryProductValues = {
  name: string
  label: string
  brandId: string | null
  categoryId: string | null
  price: string
}

export const entryProductValuesSchema: z.ZodType<EntryProductValues> = z.object(
  {
    name: z.string(),
    label: z.string(),
    brandId: z.string().nullable(),
    categoryId: z.string().nullable(),
    price: z.string(),
  }
)

/**
 * The form of a product registered from the entry: `code` as its barcode,
 * `values` as she left them (or just a name typed in the search).
 *
 * @example entryProductForm("7891000315507", { name: "Batom Matte" })
 */
export function entryProductForm(
  code: string | null,
  values: Partial<EntryProductValues> = {}
): ProductFormValues {
  const form = emptyProductForm(code ?? undefined)
  const [row] = form.variants
  const label = values.label ?? ""
  return {
    ...form,
    name: values.name ?? "",
    brandId: values.brandId ?? null,
    categoryId: values.categoryId ?? null,
    hasVariants: label.trim() !== "",
    variants: row ? [{ ...row, label, price: values.price ?? "" }] : [],
  }
}

/**
 * The part of the form the page shows, to keep on the device.
 *
 * @example entryProductValues(form.getValues()) // { name: "Batom Matte", label: "", … }
 */
export function entryProductValues(
  values: ProductFormValues
): EntryProductValues {
  const row = values.variants[0]
  return {
    name: values.name,
    label: row?.label ?? "",
    brandId: values.brandId,
    categoryId: values.categoryId,
    price: row?.price ?? "",
  }
}

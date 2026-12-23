import { zodResolver } from "@hookform/resolvers/zod"
import { useRef } from "react"
import { useForm } from "react-hook-form"

import { takenBarcode } from "../utils/describe-catalog-error"
import {
  ENTRY_PRODUCT_FIELDS,
  entryProductForm,
  type EntryProductValues,
} from "../utils/entry-product-form"
import {
  productFormSchema,
  type ProductFormValues,
} from "../utils/product-form"
import { usePhotoList } from "./use-photo-list"
import { usePhotoReading } from "./use-photo-reading"
import { useSaveProduct } from "./use-save-product"

/** How a save of "Produto novo" ended. */
export type EntryProductSave =
  | { kind: "saved"; productId: string }
  /** Another product got `code` first (another phone, or a lost answer). */
  | { kind: "taken"; code: string }
  /** Placed on the form (a field, or above the button). */
  | { kind: "failed" }

/**
 * The catalog side of "Produto novo" in the entry: the short form (in the
 * full form's shape, see `entry-product-form.ts`), its photos, a photo
 * reading kept to the fields the page shows, and the full form's save.
 * A barcode another product took meanwhile is the caller's to word, not a
 * field error.
 *
 * @example const product = useEntryProduct({ code, values: saved?.values }); const outcome = await product.save()
 */
export function useEntryProduct(options: {
  code: string | null
  values?: Partial<EntryProductValues>
}) {
  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    mode: "onTouched",
    defaultValues: entryProductForm(options.code, options.values),
  })
  const photos = usePhotoList()
  const reading = usePhotoReading(form, true, { fields: ENTRY_PRODUCT_FIELDS })
  const taken = useRef<string | null>(null)
  const saver = useSaveProduct({
    form,
    photos,
    productId: null,
    takeError: (error) => {
      taken.current = takenBarcode(error)
      return taken.current !== null
    },
  })
  const save = async (): Promise<EntryProductSave> => {
    taken.current = null
    const productId = await saver.save()
    if (productId) return { kind: "saved", productId }
    return taken.current
      ? { kind: "taken", code: taken.current }
      : { kind: "failed" }
  }
  return {
    form,
    photos,
    reading,
    save,
    saving: saver.saving,
    progress: saver.progress,
    /** The product's id once created (a later failure was a photo's). */
    productId: saver.productId,
  }
}

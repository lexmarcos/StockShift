import { zodResolver } from "@hookform/resolvers/zod"
import { useRef } from "react"
import { useForm } from "react-hook-form"

import { takenBarcode } from "../utils/describe-catalog-error"
import {
  entryProductForm,
  entryVariation,
  isCodeRead,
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
  /** `variantId`: the variation the entry's line is of. */
  | { kind: "saved"; productId: string; variantId: string | undefined }
  /** Another product got the barcode read first (another phone, or a lost answer). */
  | { kind: "taken"; code: string }
  /** Placed on the form (a field, or above the button). */
  | { kind: "failed" }

/**
 * The catalog side of "Produto novo" in the entry: the product form (as
 * she left it on this device, `kept`), its photos, the photo reading and
 * the save. `saveLabel` is the page's button, for its messages.
 * The barcode read, when another product took it meanwhile, is the caller's
 * to word; another variation's is an error on its field.
 *
 * @example const product = useEntryProduct({ origin, kept: saved?.values ?? null, saveLabel: "Cadastrar" }); const outcome = await product.save()
 */
export function useEntryProduct(options: {
  origin: { code: string | null; name: string }
  kept: ProductFormValues | null
  saveLabel: string
}) {
  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    mode: "onTouched",
    defaultValues: entryProductForm(options.origin, options.kept),
  })
  const photos = usePhotoList()
  const reading = usePhotoReading(form, true)
  const taken = useRef<string | null>(null)
  const saver = useSaveProduct({
    form,
    photos,
    productId: null,
    saveLabel: options.saveLabel,
    takeError: (error) => {
      const barcode = takenBarcode(error)
      if (barcode === null || !isCodeRead(barcode, options.origin.code))
        return false
      taken.current = barcode
      return true
    },
  })
  const save = async (): Promise<EntryProductSave> => {
    taken.current = null
    const productId = await saver.save()
    if (productId) {
      // The save wrote the API's ids into the rows.
      const { variants } = form.getValues()
      const { index } = entryVariation(variants, options.origin.code)
      return { kind: "saved", productId, variantId: variants[index]?.id }
    }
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

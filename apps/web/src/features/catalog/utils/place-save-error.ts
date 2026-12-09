import type { Path, UseFormReturn } from "react-hook-form"

import { ApiError } from "@/lib/api-client"

import { findBarcode } from "../api/find-barcode"
import {
  barcodeTakenBy,
  describeCatalogError,
  type CatalogField,
} from "./describe-catalog-error"
import { normalizeBarcode } from "./gtin"
import type { ProductFormValues } from "./product-form"

/** Which variants the failed call was about: one (an edit) or all (creation). */
export type SaveErrorScope = {
  productId: string | null
  variantIndex?: number
}

type BarcodeSpot = { variant: number; barcode: number; code: string }

function barcodeSpots(
  values: ProductFormValues,
  scope: SaveErrorScope
): BarcodeSpot[] {
  return values.variants
    .flatMap((variant, v) =>
      scope.variantIndex === undefined || scope.variantIndex === v
        ? variant.barcodes.map((barcode, b) => ({
            variant: v,
            barcode: b,
            code: normalizeBarcode(barcode.value),
          }))
        : []
    )
    .filter((spot) => spot.code !== "")
}

/**
 * The barcode the API refused as a duplicate, and the product that has it:
 * the code named in the detail when there is one, otherwise each code of
 * the save looked up (`GET /catalog/barcodes/{code}`) until one belongs to
 * another product.
 */
async function duplicateBarcode(
  spots: readonly BarcodeSpot[],
  scope: SaveErrorScope,
  named?: string
): Promise<{ spot: BarcodeSpot; productName: string | null } | null> {
  const candidates = named ? spots.filter((s) => s.code === named) : spots
  for (const spot of candidates) {
    const owner = await findBarcode(spot.code).catch(() => null)
    if (owner && owner.product.id !== scope.productId)
      return { spot, productName: owner.product.name }
  }
  const fallback = candidates[0]
  return fallback && named ? { spot: fallback, productName: null } : null
}

const VARIANT_FIELD: Partial<
  Record<CatalogField, "label" | "price" | "weight">
> = {
  label: "label",
  price: "price",
  weight: "weight",
}

/** The variant a 422 detail names ("variants[2].label: …"), if any. */
function variantInDetail(error: unknown): number | undefined {
  if (!(error instanceof ApiError)) return undefined
  const match = /variants\[(\d+)\]/.exec(error.detail)
  return match ? Number(match[1]) : undefined
}

function setFieldError(
  form: UseFormReturn<ProductFormValues>,
  path: Path<ProductFormValues>,
  message: string
): void {
  form.setError(path, { message }, { shouldFocus: true })
}

/**
 * Puts a failed product save where she can fix it: at the field (name, a
 * variation's label/price/weight, the exact barcode with the product that
 * already has it) or above the save button.
 *
 * @example await placeSaveError(form, error, { productId, variantIndex: 1 })
 */
export async function placeSaveError(
  form: UseFormReturn<ProductFormValues>,
  error: unknown,
  scope: SaveErrorScope
): Promise<void> {
  const placement = describeCatalogError(error, "save-product")
  if (placement.at === "form") {
    form.setError("root", { message: placement.message })
    return
  }
  if (placement.field === "name" || placement.field === "description") {
    setFieldError(form, placement.field, placement.message)
    return
  }
  const variantField = VARIANT_FIELD[placement.field]
  if (variantField) {
    const index = scope.variantIndex ?? variantInDetail(error) ?? 0
    setFieldError(form, `variants.${index}.${variantField}`, placement.message)
    return
  }
  const values = form.getValues()
  const found = await duplicateBarcode(
    barcodeSpots(values, scope),
    scope,
    placement.code
  )
  if (!found) {
    form.setError("root", { message: placement.message })
    return
  }
  const { spot, productName } = found
  const isDuplicate = error instanceof ApiError && error.status === 409
  const message =
    isDuplicate && productName ? barcodeTakenBy(productName) : placement.message
  setFieldError(
    form,
    `variants.${spot.variant}.barcodes.${spot.barcode}.value`,
    message
  )
}

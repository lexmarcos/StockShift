import type { Path, UseFormReturn } from "react-hook-form"

import { ApiError } from "@/lib/api-client"
import { gtin14, normalizeBarcode } from "@/utils/gtin"
import { parseBrlToCents } from "@/utils/money"

import { findBarcode } from "../api/find-barcode"
import {
  barcodeTakenBy,
  CATALOG_MESSAGES,
  describeCatalogError,
  type CatalogField,
} from "./describe-catalog-error"
import { nameKeyOf } from "./name-key"
import { parseNetContentTenths } from "./net-content"
import type { ProductFormValues, VariantFormValues } from "./product-form"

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
 * The field holding the barcode a detail names. Compared as GTIN-14: a
 * duplicate's 409 names the spelling saved on the other product, which may
 * be the 12-digit one while she typed 13. A code listed twice is on its
 * second field.
 */
function spotOf(
  spots: readonly BarcodeSpot[],
  code: string,
  repeated: boolean
): BarcodeSpot | undefined {
  const same = spots.filter((spot) => gtin14(spot.code) === gtin14(code))
  return repeated ? same.at(-1) : same[0]
}

/** Who has the code, in words: another product, or this one's other variant. */
async function takenMessage(
  code: string,
  productId: string | null
): Promise<string> {
  const owner = await findBarcode(code).catch(() => null)
  if (!owner) return CATALOG_MESSAGES.barcodeTaken
  return owner.product.id === productId
    ? CATALOG_MESSAGES.barcodeInOwnProduct
    : barcodeTakenBy(owner.product.name)
}

type VariantField = "label" | "price" | "netContent"

const VARIANT_FIELD: Partial<Record<CatalogField, VariantField>> = {
  label: "label",
  price: "price",
  netContent: "netContent",
}

/** `got 0` at the end of a price or net content detail. */
function numberIn(detail: string): number | null {
  const match = /got (-?\d+)$/.exec(detail)
  return match ? Number(match[1]) : null
}

function holdsNumber(
  variant: VariantFormValues,
  field: VariantField,
  value: number
): boolean {
  if (field === "netContent") {
    const tenths = parseNetContentTenths(variant.netContent)
    return tenths.ok && tenths.tenths === value
  }
  const parsed = parseBrlToCents(variant.price)
  return parsed.ok && parsed.cents === value
}

/**
 * The row a creation's 422 is about. The API's details name the value, not
 * the variant (`variant label "M" is used twice`, `net_content … got 0`),
 * so the row is found by its value; a missing label is the first blank one.
 * A body the API couldn't read names its row (`variants[1].net_content…`).
 */
function variantRow(
  variants: readonly VariantFormValues[],
  field: VariantField,
  detail: string
): number {
  const named = /^(?:field `)?variants\[(\d+)\]/.exec(detail)?.[1]
  if (named !== undefined) return Number(named)
  const quoted = /"([^"]*)"/.exec(detail)?.[1]
  const number = numberIn(detail)
  const rows = variants.map((variant, index) => ({ variant, index }))
  const hits =
    field === "label"
      ? rows.filter(({ variant }) =>
          quoted === undefined
            ? variant.label.trim() === ""
            : nameKeyOf(variant.label) === nameKeyOf(quoted)
        )
      : rows.filter(
          ({ variant }) =>
            number !== null && holdsNumber(variant, field, number)
        )
  const repeated = /used twice/.test(detail)
  return (repeated ? hits.at(-1) : hits[0])?.index ?? 0
}

function setFieldError(
  form: UseFormReturn<ProductFormValues>,
  path: Path<ProductFormValues>,
  message: string
): void {
  form.setError(path, { message }, { shouldFocus: true })
}

async function placeBarcodeError(
  form: UseFormReturn<ProductFormValues>,
  error: unknown,
  scope: SaveErrorScope,
  placement: { message: string; code?: string }
): Promise<void> {
  const detail = error instanceof ApiError ? error.detail : ""
  const spots = barcodeSpots(form.getValues(), scope)
  const repeated = /listed more than once/.test(detail)
  const spot = placement.code && spotOf(spots, placement.code, repeated)
  if (!spot) {
    form.setError("root", { message: placement.message })
    return
  }
  const isDuplicate = error instanceof ApiError && error.status === 409
  const message = isDuplicate
    ? await takenMessage(spot.code, scope.productId)
    : placement.message
  setFieldError(
    form,
    `variants.${spot.variant}.barcodes.${spot.barcode}.value`,
    message
  )
}

/**
 * Puts a failed product save where she can fix it: at the field (name,
 * description, tags, a variation's label/price/net content, the exact barcode
 * with the product that already has it) or above the save button.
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
  const { field } = placement
  if (field === "name" || field === "description" || field === "tags") {
    setFieldError(form, field, placement.message)
    return
  }
  const variantField = VARIANT_FIELD[field]
  if (!variantField) {
    await placeBarcodeError(form, error, scope, placement)
    return
  }
  const detail = error instanceof ApiError ? error.detail : ""
  const index =
    scope.variantIndex ??
    variantRow(form.getValues("variants"), variantField, detail)
  setFieldError(form, `variants.${index}.${variantField}`, placement.message)
}

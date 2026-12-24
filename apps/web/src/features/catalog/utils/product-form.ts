import { z } from "zod"

import type {
  CreateProductRequest,
  NewVariantRequest,
  Product,
} from "@/types/api"
import {
  gtin14,
  gtinProblem,
  normalizeBarcode,
  type GtinProblem,
} from "@/utils/gtin"
import { formatAmount, moneyErrorMessage, parseBrlToCents } from "@/utils/money"

import { nameKeyOf } from "./name-key"
import {
  NET_CONTENT_UNITS,
  netContentText,
  parseNetContentTenths,
} from "./net-content"

// The product form's values and rules. Prices and net contents stay text
// while she types ("39,9" is fine mid-way) and become integers only on
// submit.

// The API's limits (apps/api/crates/catalog/domain: tags.rs, text.rs,
// variants.rs), checked here too so she sees them next to the field.
export const MAX_PRODUCT_NAME_LENGTH = 120
export const MAX_TAGS = 20
export const MAX_TAG_LENGTH = 60
export const MAX_LABEL_LENGTH = 60
/** Per product creation; variations added later go one by one. */
export const MAX_NEW_VARIANTS = 50

const GTIN_MESSAGES: Record<GtinProblem, string> = {
  "not-digits": "Use só números no código de barras.",
  length:
    "O código de barras tem 8, 12, 13 ou 14 números. Confira se faltou algum.",
  "check-digit":
    "Este código de barras não confere. Confira os números na embalagem.",
}

const barcodeSchema = z.object({
  value: z.string().superRefine((raw, ctx) => {
    const code = normalizeBarcode(raw)
    if (code === "") return
    const problem = gtinProblem(code)
    if (problem)
      ctx.addIssue({ code: "custom", message: GTIN_MESSAGES[problem] })
  }),
})

const priceSchema = z.string().superRefine((raw, ctx) => {
  const parsed = parseBrlToCents(raw)
  if (!parsed.ok)
    ctx.addIssue({ code: "custom", message: moneyErrorMessage(parsed.reason) })
})

const netContentSchema = z.string().superRefine((raw, ctx) => {
  const parsed = parseNetContentTenths(raw)
  if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.message })
})

const variantSchema = z.object({
  /** Stable React key; never sent. */
  key: z.string(),
  /** The variant's id once it exists on the server. */
  id: z.string().optional(),
  label: z
    .string()
    .max(MAX_LABEL_LENGTH, `Use até ${MAX_LABEL_LENGTH} caracteres.`),
  price: priceSchema,
  /** The amount as typed ("3,5"); empty = none. */
  netContent: netContentSchema,
  /** Its unit: g by default, whether or not an amount is typed. */
  netContentUnit: z.enum(NET_CONTENT_UNITS),
  barcodes: z.array(barcodeSchema),
})

export type VariantFormValues = z.infer<typeof variantSchema>

/** With variations: every label filled and different from the others. */
function checkLabels(
  variants: readonly VariantFormValues[],
  ctx: z.RefinementCtx
): void {
  const keys = variants.map((variant) => nameKeyOf(variant.label))
  keys.forEach((key, index) => {
    const path = ["variants", index, "label"]
    if (key === "")
      ctx.addIssue({
        code: "custom",
        path,
        message: "Dê um nome à variação, como 100 ml.",
      })
    else if (keys.indexOf(key) !== index)
      ctx.addIssue({
        code: "custom",
        path,
        message: "Já existe uma variação com este nome. Use outro.",
      })
  })
}

/**
 * One barcode, one variant: also inside the same product, in any spelling
 * (a UPC-A and its 13-digit EAN form are one barcode).
 */
function checkRepeatedBarcodes(
  variants: readonly VariantFormValues[],
  ctx: z.RefinementCtx
): void {
  const seen = new Set<string>()
  variants.forEach((variant, v) =>
    variant.barcodes.forEach((barcode, b) => {
      const code = normalizeBarcode(barcode.value)
      if (code === "") return
      const identity = gtin14(code)
      if (seen.has(identity))
        ctx.addIssue({
          code: "custom",
          path: ["variants", v, "barcodes", b, "value"],
          message: "Este código já está em outra linha deste produto.",
        })
      seen.add(identity)
    })
  )
}

export const productFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Informe o nome do produto.")
      .max(
        MAX_PRODUCT_NAME_LENGTH,
        `Use até ${MAX_PRODUCT_NAME_LENGTH} caracteres.`
      ),
    brandId: z.string().nullable(),
    categoryId: z.string().nullable(),
    tags: z
      .array(z.string())
      .max(MAX_TAGS, `Use até ${MAX_TAGS} características.`),
    description: z.string().max(2000, "Use até 2.000 caracteres na descrição."),
    hasVariants: z.boolean(),
    variants: z.array(variantSchema).min(1),
  })
  .superRefine((values, ctx) => {
    if (values.hasVariants) checkLabels(values.variants, ctx)
    checkRepeatedBarcodes(values.variants, ctx)
  })

export type ProductFormValues = z.infer<typeof productFormSchema>

let keySequence = 0

/** A fresh variant row's React key. */
export function newVariantKey(): string {
  keySequence += 1
  return `variant-row-${keySequence}`
}

/** An empty variant row (price required, the rest optional). */
export function emptyVariant(barcode = ""): VariantFormValues {
  return {
    key: newVariantKey(),
    label: "",
    price: "",
    netContent: "",
    netContentUnit: "g",
    barcodes: [{ value: barcode }],
  }
}

/**
 * A new product: one variant, no variations; `barcode` prefills its code
 * (a scanned code no product has yet).
 *
 * @example emptyProductForm("7891000315507")
 */
export function emptyProductForm(barcode?: string): ProductFormValues {
  return {
    name: "",
    brandId: null,
    categoryId: null,
    tags: [],
    description: "",
    hasVariants: false,
    variants: [emptyVariant(barcode)],
  }
}

/**
 * The form for an existing product: its active variants (archived ones are
 * managed from the product page), with variations on when there's more
 * than one or the only one has a label.
 *
 * @example productFormValues(product)
 */
export function productFormValues(product: Product): ProductFormValues {
  const active = product.variants.filter((variant) => !variant.archived)
  return {
    name: product.name,
    brandId: product.brand?.id ?? null,
    categoryId: product.category?.id ?? null,
    tags: product.tags.map((tag) => tag.name),
    description: product.description ?? "",
    hasVariants: active.length > 1 || active[0]?.label != null,
    variants: active.map((variant) => ({
      key: newVariantKey(),
      id: variant.id,
      label: variant.label ?? "",
      price: formatAmount(variant.sale_price_cents),
      netContent: variant.net_content
        ? netContentText(variant.net_content.amount_tenths)
        : "",
      netContentUnit: variant.net_content?.unit ?? "g",
      barcodes: variant.barcodes.length
        ? variant.barcodes.map((value) => ({ value }))
        : [{ value: "" }],
    })),
  }
}

/** Tenths of a net content the schema already accepted (null = none). */
function tenths(netContent: string): number | null {
  const parsed = parseNetContentTenths(netContent)
  if (!parsed.ok)
    throw new Error(`net content "${netContent}" should have been validated`)
  return parsed.tenths
}

/** Cents of a price the schema already accepted. */
function cents(price: string): number {
  const parsed = parseBrlToCents(price)
  if (!parsed.ok) throw new Error(`price "${price}" should have been validated`)
  return parsed.cents
}

/** The variant as the API takes it (label null when there are no variations). */
export function variantInput(
  variant: VariantFormValues,
  hasVariants: boolean
): Required<NewVariantRequest> {
  const amount = tenths(variant.netContent)
  return {
    label: hasVariants ? variant.label.trim() : null,
    sale_price_cents: cents(variant.price),
    net_content:
      amount === null
        ? null
        : { amount_tenths: amount, unit: variant.netContentUnit },
    barcodes: variant.barcodes
      .map((barcode) => normalizeBarcode(barcode.value))
      .filter((code) => code !== ""),
  }
}

/**
 * `POST /catalog/products` body for a new product.
 *
 * @example createProductRequest(values)
 */
export function createProductRequest(
  values: ProductFormValues
): CreateProductRequest {
  const description = values.description.trim()
  return {
    name: values.name.trim(),
    description: description === "" ? null : description,
    brand_id: values.brandId,
    category_id: values.categoryId,
    tags: values.tags,
    variants: values.variants.map((variant) =>
      variantInput(variant, values.hasVariants)
    ),
  }
}

import { z } from "zod"

import type {
  BarcodeLookup,
  Brand,
  CategoryNode,
  NamedRef,
  Photo,
  PriceChange,
  Product,
  ProductCategory,
  ProductPage,
  ProductSummary,
  Tag,
  Variant,
} from "../types"

// Response schemas for the catalog API, typed against `../types` so a
// contract change that a schema doesn't follow fails `tsc -b`.

export const namedRefSchema: z.ZodType<NamedRef> = z.object({
  id: z.string(),
  name: z.string(),
})

export const brandSchema: z.ZodType<Brand> = z.object({
  id: z.string(),
  name: z.string(),
  product_count: z.number().int(),
})

export const categoryNodeSchema: z.ZodType<CategoryNode> = z.object({
  id: z.string(),
  name: z.string(),
  parent_id: z.string().nullable(),
  product_count: z.number().int(),
  get children() {
    return z.array(categoryNodeSchema)
  },
})

export const tagSchema: z.ZodType<Tag> = z.object({
  id: z.string(),
  name: z.string(),
  product_count: z.number().int(),
})

export const photoSchema: z.ZodType<Photo> = z.object({
  id: z.string(),
  url: z.string(),
  content_type: z.string(),
  width: z.number().int(),
  height: z.number().int(),
})

export const variantSchema: z.ZodType<Variant> = z.object({
  id: z.string(),
  label: z.string().nullable(),
  weight_grams: z.number().int().nullable(),
  sale_price_cents: z.number().int(),
  barcodes: z.array(z.string()),
  archived: z.boolean(),
})

export const productSummarySchema: z.ZodType<ProductSummary> = z.object({
  id: z.string(),
  name: z.string(),
  brand: namedRefSchema.nullable(),
  category: namedRefSchema.nullable(),
  cover_photo: photoSchema.nullable(),
  variant_count: z.number().int(),
  price_min_cents: z.number().int(),
  price_max_cents: z.number().int(),
  archived: z.boolean(),
})

const productCategorySchema: z.ZodType<ProductCategory> = z.object({
  id: z.string(),
  name: z.string(),
  parent: namedRefSchema.nullable(),
})

export const productSchema: z.ZodType<Product> = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  brand: namedRefSchema.nullable(),
  category: productCategorySchema.nullable(),
  tags: z.array(namedRefSchema),
  photos: z.array(photoSchema),
  variants: z.array(variantSchema),
  archived: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
})

export const productPageSchema: z.ZodType<ProductPage> = z.object({
  items: z.array(productSummarySchema),
  next_cursor: z.string().nullable(),
})

export const priceChangeSchema: z.ZodType<PriceChange> = z.object({
  sale_price_cents: z.number().int(),
  changed_at: z.string(),
  changed_by: z.object({ id: z.string(), display_name: z.string() }),
})

export const barcodeLookupSchema: z.ZodType<BarcodeLookup> = z.object({
  product: productSummarySchema,
  variant: variantSchema,
})

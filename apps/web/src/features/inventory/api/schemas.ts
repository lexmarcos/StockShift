import { z } from "zod"

import type {
  Entry,
  EntryKind,
  EntryItemView,
  EntryPage,
  Lot,
  Movement,
  UserRef,
  OverviewPage,
  ProductStock,
  StoreMember,
  StorePrice,
  StoreRef,
  UnitDetail,
  VariantRef,
  VariantStock,
  WriteOff,
  WriteOffReason,
} from "@/types/api"

// Response schemas for the inventory API, typed against the generated DTOs
// (`types/api.ts`), so a field the API spells differently fails `tsc -b`
// here. Nullable fields are required, as in the catalog: the API always
// sends them (`Option` without `skip_serializing_if`).

export const storeRefSchema: z.ZodType<StoreRef> = z.object({
  id: z.string(),
  name: z.string(),
})

export const storeMemberSchema: z.ZodType<StoreMember> = z.object({
  id: z.string(),
  display_name: z.string(),
  email: z.string(),
})

export const productStockSchema: z.ZodType<ProductStock> = z.object({
  product_id: z.string(),
  in_stock: z.number().int(),
  lots: z.number().int(),
})

export const storePriceSchema: z.ZodType<StorePrice> = z.object({
  variant_id: z.string(),
  sale_price_cents: z.number().int(),
  overridden: z.boolean(),
})

export const variantRefSchema: z.ZodType<VariantRef> = z.object({
  id: z.string(),
  label: z.string().nullable(),
  product: z.object({
    id: z.string(),
    name: z.string(),
    brand: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
})

const writeOffReasonSchema: z.ZodType<WriteOffReason> = z.enum([
  "damaged",
  "expired",
  "gift",
  "own_use",
  "lost",
  "other",
])

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const lotSchema: z.ZodType<Lot> = z.object({
  id: z.string(),
  code: z.string().nullable(),
  expires_on: isoDate.nullable(),
})

export const personSchema: z.ZodType<UserRef> = z.object({
  id: z.string(),
  display_name: z.string(),
})

const entryItemSchema: z.ZodType<EntryItemView> = z.object({
  variant: variantRefSchema,
  lot: lotSchema,
  quantity: z.number().int(),
  // null without costs.view: the API never sends costs to sellers.
  unit_cost_cents: z.number().int().nullable(),
  unit_codes: z.array(z.string()),
})

export const entryKindSchema: z.ZodType<EntryKind> = z.enum([
  "purchase",
  "opening",
])

export const entrySchema: z.ZodType<Entry> = z.object({
  id: z.string(),
  kind: entryKindSchema,
  store: storeRefSchema,
  created_at: z.string(),
  created_by: personSchema,
  note: z.string().nullable(),
  items: z.array(entryItemSchema),
})

export const entryPageSchema: z.ZodType<EntryPage> = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      kind: entryKindSchema,
      store: storeRefSchema,
      created_at: z.string(),
      created_by: personSchema,
      note: z.string().nullable(),
      item_count: z.number().int(),
      unit_count: z.number().int(),
    })
  ),
  next_cursor: z.string().nullable(),
})

const movementSchema: z.ZodType<Movement> = z.object({
  kind: z.enum([
    "received",
    "written_off",
    "transferred_out",
    "transferred_in",
    "transfer_returned",
    "sold",
    "returned",
    "count_adjusted",
  ]),
  at: z.string(),
  by: personSchema,
  from_store: storeRefSchema.nullable(),
  to_store: storeRefSchema.nullable(),
  reference: z
    .object({
      kind: z.enum(["entry", "write_off", "transfer", "sale", "count"]),
      id: z.string(),
    })
    .nullable(),
  reason: writeOffReasonSchema.nullable(),
  note: z.string().nullable(),
})

export const unitDetailSchema: z.ZodType<UnitDetail> = z.object({
  code: z.string(),
  status: z.enum(["in_stock", "in_transit", "sold", "written_off"]),
  store: storeRefSchema.nullable(),
  // null without costs.view.
  cost_cents: z.number().int().nullable(),
  variant: variantRefSchema,
  lot: lotSchema,
  expired: z.boolean(),
  sale_price_cents: z.number().int(),
  received_at: z.string(),
  history: z.array(movementSchema),
})

export const variantStockSchema: z.ZodType<VariantStock> = z.object({
  variant: variantRefSchema,
  stores: z.array(
    z.object({
      store: storeRefSchema,
      sale_price_cents: z.number().int(),
      overridden: z.boolean(),
      in_stock: z.number().int(),
      in_transit: z.number().int(),
      lots: z.array(
        z.object({
          lot: lotSchema,
          in_stock: z.number().int(),
          expired: z.boolean(),
        })
      ),
    })
  ),
})

export const stockOverviewPageSchema: z.ZodType<OverviewPage> = z.object({
  items: z.array(
    z.object({
      variant: variantRefSchema,
      in_stock: z.number().int(),
      in_transit: z.number().int(),
      next_expiry: isoDate.nullable(),
      stores: z.array(
        z.object({
          store_id: z.string(),
          in_stock: z.number().int(),
          in_transit: z.number().int(),
        })
      ),
    })
  ),
  next_cursor: z.string().nullable(),
})

export const writeOffSchema: z.ZodType<WriteOff> = z.object({
  id: z.string(),
  reason: writeOffReasonSchema,
  units: z.array(z.object({ code: z.string() })),
})

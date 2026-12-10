import { z } from "zod"

import type {
  Cancellation,
  Customer,
  CustomerPage,
  CustomerRef,
  Lot,
  PaymentMethodView,
  PaymentView,
  Sale,
  SaleLine,
  SalePage,
  SaleStatusView,
  SaleSummary,
  StoreRef,
  UnitForSale,
  UserRef,
  VariantRef,
} from "@/types/api"

// Response schemas for the sales API, typed against the generated DTOs
// (`types/api.ts`), so a field the API spells differently fails `tsc -b`
// here. Nullable fields are required: the API always sends them. Costs and
// profit are `null` for callers without `costs.view` (`ShownCost`).

const storeRefSchema: z.ZodType<StoreRef> = z.object({
  id: z.string(),
  name: z.string(),
})

const userRefSchema: z.ZodType<UserRef> = z.object({
  id: z.string(),
  display_name: z.string(),
})

const variantRefSchema: z.ZodType<VariantRef> = z.object({
  id: z.string(),
  label: z.string().nullable(),
  product: z.object({
    id: z.string(),
    name: z.string(),
    brand: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
})

export const lotSchema: z.ZodType<Lot> = z.object({
  id: z.string(),
  code: z.string().nullable(),
  expires_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
})

const shownCostSchema = z.number().int().nullable()

const paymentMethodSchema: z.ZodType<PaymentMethodView> = z.enum([
  "cash",
  "pix",
  "debit_card",
  "credit_card",
  "fiado",
])

const paymentSchema: z.ZodType<PaymentView> = z.object({
  method: paymentMethodSchema,
  amount_cents: z.number().int(),
})

const saleStatusSchema: z.ZodType<SaleStatusView> = z.enum([
  "completed",
  "cancelled",
])

const customerRefSchema: z.ZodType<CustomerRef> = z.object({
  id: z.string(),
  name: z.string(),
})

const saleLineSchema: z.ZodType<SaleLine> = z.object({
  code: z.string(),
  variant: variantRefSchema,
  lot: lotSchema,
  unit_price_cents: z.number().int(),
  unit_cost_cents: shownCostSchema,
  returned: z.boolean(),
})

const cancellationSchema: z.ZodType<Cancellation> = z.object({
  by: userRefSchema,
  at: z.string(),
  reason: z.string().nullable(),
  refunds: z.array(paymentSchema),
})

export const saleSchema: z.ZodType<Sale> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: saleStatusSchema,
  sold_at: z.string(),
  seller: userRefSchema,
  customer: customerRefSchema.nullable(),
  note: z.string().nullable(),
  lines: z.array(saleLineSchema),
  subtotal_cents: z.number().int(),
  discount_cents: z.number().int(),
  total_cents: z.number().int(),
  payments: z.array(paymentSchema),
  cost_cents: shownCostSchema,
  profit_cents: shownCostSchema,
  cancellation: cancellationSchema.nullable(),
})

const saleSummarySchema: z.ZodType<SaleSummary> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: saleStatusSchema,
  sold_at: z.string(),
  seller: userRefSchema,
  customer: customerRefSchema.nullable(),
  unit_count: z.number().int(),
  total_cents: z.number().int(),
})

export const salePageSchema: z.ZodType<SalePage> = z.object({
  items: z.array(saleSummarySchema),
  next_cursor: z.string().nullable(),
})

export const unitForSaleSchema: z.ZodType<UnitForSale> = z.object({
  code: z.string(),
  variant: variantRefSchema,
  photo_url: z.string().nullable(),
  lot: lotSchema,
  price_cents: z.number().int(),
  cost_cents: shownCostSchema,
  sellable: z.boolean(),
  refusal: z.string().nullable(),
})

export const customerSchema: z.ZodType<Customer> = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  archived: z.boolean(),
  created_at: z.string(),
})

export const customerPageSchema: z.ZodType<CustomerPage> = z.object({
  items: z.array(customerSchema),
  next_cursor: z.string().nullable(),
})

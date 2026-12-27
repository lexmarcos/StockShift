import { z } from "zod"

import type {
  AllocationView,
  Cancellation,
  Customer,
  CustomerAccount,
  CustomerPage,
  CustomerRef,
  FiadoSummary,
  FiadoView,
  InstallmentState,
  InstallmentView,
  LateCustomer,
  LatePage,
  Lot,
  OldDebtAllocationView,
  OldDebtLineView,
  OldDebtView,
  PaymentCharge,
  PaymentLinkRef,
  PaymentMethodView,
  PaymentView,
  ReceivedPayment,
  Sale,
  SaleLine,
  SalePage,
  SalePaymentView,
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

export const storeRefSchema: z.ZodType<StoreRef> = z.object({
  id: z.string(),
  name: z.string(),
})

export const userRefSchema: z.ZodType<UserRef> = z.object({
  id: z.string(),
  display_name: z.string(),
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

export const lotSchema: z.ZodType<Lot> = z.object({
  id: z.string(),
  code: z.string().nullable(),
  expires_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
})

const shownCostSchema = z.number().int().nullable()

export const paymentMethodSchema: z.ZodType<PaymentMethodView> = z.enum([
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

const paymentChargeSchema: z.ZodType<PaymentCharge> = z.object({
  id: z.string(),
  installments: z.number().int(),
  nsu: z.string().nullable(),
  aut: z.string().nullable(),
  card_brand: z.string().nullable(),
})

const paymentLinkRefSchema: z.ZodType<PaymentLinkRef> = z.object({
  id: z.string(),
})

/** A sale's payment; a refund (`paymentSchema`) never carries a charge or a link. */
const salePaymentSchema: z.ZodType<SalePaymentView> = z.object({
  method: paymentMethodSchema,
  amount_cents: z.number().int(),
  charge: paymentChargeSchema.nullable(),
  payment_link: paymentLinkRefSchema.nullable(),
  card_installments: z.number().int().nullable(),
})

const saleStatusSchema: z.ZodType<SaleStatusView> = z.enum([
  "completed",
  "cancelled",
])

export const customerRefSchema: z.ZodType<CustomerRef> = z.object({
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

const isoDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const installmentStateSchema: z.ZodType<InstallmentState> = z.enum([
  "open",
  "late",
  "paid",
  "voided",
])

const installmentSchema: z.ZodType<InstallmentView> = z.object({
  number: z.number().int(),
  due_on: isoDaySchema,
  amount_cents: z.number().int(),
  paid_cents: z.number().int(),
  state: installmentStateSchema,
  days_late: z.number().int(),
})

const fiadoSchema: z.ZodType<FiadoView> = z.object({
  amount_cents: z.number().int(),
  paid_cents: z.number().int(),
  open_cents: z.number().int(),
  installments: z.array(installmentSchema),
})

const fiadoSummarySchema: z.ZodType<FiadoSummary> = z.object({
  amount_cents: z.number().int(),
  paid_cents: z.number().int(),
  installment_count: z.number().int(),
})

export const saleSchema: z.ZodType<Sale> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: saleStatusSchema,
  sold_at: z.string(),
  sold_on: z.string(),
  seller: userRefSchema,
  customer: customerRefSchema.nullable(),
  note: z.string().nullable(),
  lines: z.array(saleLineSchema),
  subtotal_cents: z.number().int(),
  discount_cents: z.number().int(),
  total_cents: z.number().int(),
  payments: z.array(salePaymentSchema),
  cost_cents: shownCostSchema,
  profit_cents: shownCostSchema,
  cancellation: cancellationSchema.nullable(),
  fiado: fiadoSchema.nullable(),
})

const saleSummarySchema: z.ZodType<SaleSummary> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: saleStatusSchema,
  sold_at: z.string(),
  sold_on: z.string(),
  seller: userRefSchema,
  customer: customerRefSchema.nullable(),
  unit_count: z.number().int(),
  total_cents: z.number().int(),
  fiado: fiadoSummarySchema.nullable(),
  payment_link: paymentLinkRefSchema.nullable(),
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

const allocationSchema: z.ZodType<AllocationView> = z.object({
  sale_id: z.string(),
  number: z.number().int(),
  due_on: isoDaySchema,
  amount_cents: z.number().int(),
})

const oldDebtLineSchema: z.ZodType<OldDebtLineView> = z.object({
  kind: z.enum(["purchase", "payment"]),
  amount_cents: z.number().int(),
  happened_on: isoDaySchema.nullable(),
  description: z.string().nullable(),
})

export const oldDebtSchema: z.ZodType<OldDebtView> = z.object({
  id: z.string(),
  customer_id: z.string(),
  store: storeRefSchema,
  opening_cents: z.number().int(),
  amount_cents: z.number().int(),
  paid_cents: z.number().int(),
  open_cents: z.number().int(),
  as_of: isoDaySchema,
  due_on: isoDaySchema.nullable(),
  state: installmentStateSchema,
  days_late: z.number().int(),
  note: z.string().nullable(),
  recorded_at: z.string(),
  recorded_by: userRefSchema,
  voided: z
    .object({
      voided_at: z.string(),
      voided_by: userRefSchema,
      reason: z.string().nullable(),
    })
    .nullable(),
  lines: z.array(oldDebtLineSchema),
})

const oldDebtAllocationSchema: z.ZodType<OldDebtAllocationView> = z.object({
  old_debt_id: z.string(),
  as_of: isoDaySchema,
  amount_cents: z.number().int(),
})

export const receivedPaymentSchema: z.ZodType<ReceivedPayment> = z.object({
  id: z.string(),
  customer_id: z.string(),
  store: storeRefSchema,
  method: paymentMethodSchema,
  amount_cents: z.number().int(),
  card_installments: z.number().int().nullable(),
  note: z.string().nullable(),
  received_at: z.string(),
  received_on: z.string(),
  received_by: userRefSchema,
  allocations: z.array(allocationSchema),
  old_debt_allocations: z.array(oldDebtAllocationSchema),
})

export const customerAccountSchema: z.ZodType<CustomerAccount> = z.object({
  customer: customerSchema,
  balance_cents: z.number().int(),
  late_cents: z.number().int(),
  old_debts: z.array(oldDebtSchema),
  installments: z.array(
    z.object({
      sale_id: z.string(),
      store: storeRefSchema,
      sold_at: z.string(),
      sold_on: z.string(),
      installment_count: z.number().int(),
      installment: installmentSchema,
    })
  ),
  payments: z.array(receivedPaymentSchema),
})

const lateCustomerSchema: z.ZodType<LateCustomer> = z.object({
  customer: customerRefSchema,
  phone: z.string().nullable(),
  balance_cents: z.number().int(),
  late_cents: z.number().int(),
  late_installments: z.number().int(),
  late_old_debts: z.number().int(),
  oldest_due_on: isoDaySchema,
  days_late: z.number().int(),
})

export const latePageSchema: z.ZodType<LatePage> = z.object({
  items: z.array(lateCustomerSchema),
  next_cursor: z.string().nullable(),
})

import { z } from "zod"

import type {
  BrandSales,
  BrandWorth,
  DaySales,
  ExpiringLot,
  ExpiringReport,
  ExpiringUnits,
  ExpiryGroup,
  FiadoCustomer,
  FiadoReport,
  LossesReport,
  MethodReceived,
  MonthReport,
  PeriodFigures,
  ProductSales,
  Received,
  ReportPeriod,
  RunningLow,
  RunningLowItem,
  SalesByBrand,
  SalesByProduct,
  SoldTotals,
  StockValue,
  StockWorth,
  StoreRef,
  StoreWorth,
  UnitsWorth,
  VariantRef,
  WriteOffReason,
  WrittenOffUnits,
} from "@/types/api"

// Response schemas of `GET /reports/*`, typed against the generated DTOs.
// Every nullable field is required: the API always sends it. A cost or a
// profit is `null` for whoever lacks `costs.view`, and the screens leave
// that part out.

const cents = z.number().int()
const count = z.number().int()
const shownCost = cents.nullable()
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const cursor = z.string().nullable()

const namedRef = z.object({ id: z.string(), name: z.string() })
const storeRef: z.ZodType<StoreRef> = namedRef
const variantRef: z.ZodType<VariantRef> = z.object({
  id: z.string(),
  label: z.string().nullable(),
  product: z.object({
    id: z.string(),
    name: z.string(),
    brand: namedRef.nullable(),
  }),
})

const period: z.ZodType<ReportPeriod> = z.object({ from: day, to: day })

const methodReceived: z.ZodType<MethodReceived> = z.object({
  method: z.enum(["cash", "pix", "debit_card", "credit_card", "fiado"]),
  total_cents: cents,
  from_sales_cents: cents,
  from_fiado_cents: cents,
  refunded_cents: cents,
})

const received: z.ZodType<Received> = z.object({
  total_cents: cents,
  from_sales_cents: cents,
  from_fiado_cents: cents,
  refunded_cents: cents,
  by_card_cents: cents,
  by_method: z.array(methodReceived),
})

const periodFigures: z.ZodType<PeriodFigures> = z.object({
  period,
  sold_cents: cents,
  sale_count: count,
  cancelled_count: count,
  profit_cents: shownCost,
  received,
})

const daySales: z.ZodType<DaySales> = z.object({
  on: day,
  sold_cents: cents,
  sale_count: count,
})

export const monthReportSchema: z.ZodType<MonthReport> = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  finished: z.boolean(),
  current: periodFigures,
  previous: periodFigures,
  first_sale_on: day.nullable(),
  today: daySales,
})

const soldTotals: z.ZodType<SoldTotals> = z.object({
  units: count,
  net_cents: cents,
  profit_cents: shownCost,
})

const brandSales: z.ZodType<BrandSales> = z.object({
  brand: namedRef.nullable(),
  sold: soldTotals,
})

export const salesByBrandSchema: z.ZodType<SalesByBrand> = z.object({
  total: soldTotals,
  items: z.array(brandSales),
})

const productSales: z.ZodType<ProductSales> = z.object({
  variant: variantRef,
  sold: soldTotals,
})

export const salesByProductSchema: z.ZodType<SalesByProduct> = z.object({
  total: soldTotals,
  items: z.array(productSales),
  next_cursor: cursor,
})

const fiadoCustomer: z.ZodType<FiadoCustomer> = z.object({
  customer: namedRef,
  phone: z.string().nullable(),
  balance_cents: cents,
  late_cents: cents,
  late_installments: count,
  late_old_debts: count,
  oldest_due_on: day.nullable(),
  days_late: count,
  next_due_on: day.nullable(),
})

export const fiadoReportSchema: z.ZodType<FiadoReport> = z.object({
  balance_cents: cents,
  late_cents: cents,
  due_soon: period,
  due_soon_cents: cents,
  items: z.array(fiadoCustomer),
  next_cursor: cursor,
})

const runningLowItem: z.ZodType<RunningLowItem> = z.object({
  variant: variantRef,
  store: storeRef,
  sold_units: count,
  available_units: count,
  incoming_units: count,
})

export const runningLowSchema: z.ZodType<RunningLow> = z.object({
  period,
  items: z.array(runningLowItem),
  next_cursor: cursor,
})

const expiryGroup: z.ZodType<ExpiryGroup> = z.enum([
  "expired",
  "within_30_days",
  "within_60_days",
  "within_90_days",
])

const expiringUnits: z.ZodType<ExpiringUnits> = z.object({
  units: count,
  reserved_units: count,
  cost_cents: shownCost,
})

const expiringLot: z.ZodType<ExpiringLot> = z.object({
  group: expiryGroup,
  days_left: z.number().int(),
  variant: variantRef,
  lot: z.object({
    id: z.string(),
    code: z.string().nullable(),
    expires_on: day.nullable(),
  }),
  store: storeRef,
  stock: expiringUnits,
})

export const expiringReportSchema: z.ZodType<ExpiringReport> = z.object({
  today: day,
  groups: z.array(z.object({ group: expiryGroup, total: expiringUnits })),
  items: z.array(expiringLot),
  next_cursor: cursor,
})

const unitsWorth: z.ZodType<UnitsWorth> = z.object({
  units: count,
  cost_cents: shownCost,
  price_cents: cents,
  unpriced_units: count,
})

const stockWorth: z.ZodType<StockWorth> = z.object({
  sellable: unitsWorth,
  expired: unitsWorth,
  in_transit: unitsWorth,
})

const storeWorth: z.ZodType<StoreWorth> = z.object({
  store: storeRef,
  worth: stockWorth,
})

const brandWorth: z.ZodType<BrandWorth> = z.object({
  brand: namedRef.nullable(),
  worth: stockWorth,
})

export const stockValueSchema: z.ZodType<StockValue> = z.object({
  total: stockWorth,
  by_store: z.array(storeWorth),
  by_brand: z.array(brandWorth),
})

const writeOffReason: z.ZodType<WriteOffReason> = z.enum([
  "damaged",
  "expired",
  "gift",
  "own_use",
  "lost",
  "other",
])

const writtenOffUnits: z.ZodType<WrittenOffUnits> = z.object({
  units: count,
  cost_cents: shownCost,
})

export const lossesReportSchema: z.ZodType<LossesReport> = z.object({
  period,
  lost: writtenOffUnits,
  given_or_used: writtenOffUnits,
  reasons: z.array(
    z.object({
      reason: writeOffReason,
      is_loss: z.boolean(),
      total: writtenOffUnits,
    })
  ),
})

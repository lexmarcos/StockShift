import { shownCost } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { SalesCustomerRoutes } from "@/testing/fake-sales-customers"
import type { MoneyRow } from "@/testing/fake-sales-rules"
import type {
  FiadoSummary,
  FiadoView,
  PaymentCharge,
  PaymentLinkRef,
  PaymentMethodView,
  PaymentView,
  Sale,
  SaleSummary,
  UserRef,
} from "@/types/api"

// How FakeSalesApi stores a sale and shows it (apps/api sales
// `sale_read.rs`): costs and profit only for `costs.view`; the fiado part
// from the fiado book (`fake-sales-fiado.ts`).

/** The fiado book, as the views read it. */
export type FiadoReader = {
  saleView: (sale: StoredSale, today: string) => FiadoView | null
  summary: (sale: StoredSale) => FiadoSummary | null
}

/** The card charges, as the views read them. */
export type ChargeReader = {
  paymentCharge: (row: MoneyRow) => PaymentCharge | null
}

/** Who asks: their permissions decide whether costs show. */
type Viewer = { permissions: readonly string[] }

type StoredLine = { code: string; priceCents: number; returned: boolean }

export type StoredSale = {
  id: string
  key: string
  storeId: string
  status: "completed" | "cancelled"
  /** When it was recorded. */
  soldAt: string
  /** The day it was made. */
  soldOn: string
  seller: UserRef
  customerId: string | null
  note: string | null
  lines: StoredLine[]
  subtotal: number
  discount: number
  total: number
  payments: MoneyRow[]
  cancellation: {
    by: UserRef
    at: string
    reason: string | null
    refunds: MoneyRow[]
  } | null
}

/**
 * A sale to seed: units in stock in `store` sold at the store's price, on
 * `day` (today by default). A fiado row gets its installments.
 */
export type SaleFixture = {
  id?: string
  store: string
  codes: readonly string[]
  payments?: MoneyRow[]
  customerId?: string | null
  discountCents?: number
  by?: UserRef
  day?: string
  /** The day it was made, when typed in later on `day`. */
  soldOn?: string
}

const PAYMENT_VIEWS: readonly PaymentMethodView[] = [
  "cash",
  "pix",
  "debit_card",
  "credit_card",
  "fiado",
]

/**
 * Stored sales as the API's DTOs, reading units and customers.
 *
 * @example new SaleViews(store, customers, fiado, charges).view(sale, me, today).profit_cents
 */
export class SaleViews {
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes
  private readonly fiado: FiadoReader
  private readonly charges: ChargeReader

  constructor(
    store: InventoryStore,
    customers: SalesCustomerRoutes,
    fiado: FiadoReader,
    charges: ChargeReader
  ) {
    this.store = store
    this.customers = customers
    this.fiado = fiado
    this.charges = charges
  }

  summary(sale: StoredSale): SaleSummary {
    const customer = this.customers.find(sale.customerId)
    return {
      id: sale.id,
      store: this.store.storeRef(sale.storeId) ?? {
        id: sale.storeId,
        name: "?",
      },
      status: sale.status,
      sold_at: sale.soldAt,
      sold_on: sale.soldOn,
      seller: sale.seller,
      customer: customer ? { id: customer.id, name: customer.name } : null,
      unit_count: sale.lines.length,
      total_cents: sale.total,
      fiado: this.fiado.summary(sale),
      payment_link: paymentLinkOf(sale.payments),
    }
  }

  view(sale: StoredSale, me: Viewer, today: string): Sale {
    const cost = sale.lines.reduce(
      (sum, line) => sum + this.store.unitByCode(line.code).costCents,
      0
    )
    return {
      ...this.summary(sale),
      note: sale.note,
      lines: sale.lines.map((line) => this.line(line, me)),
      subtotal_cents: sale.subtotal,
      discount_cents: sale.discount,
      total_cents: sale.total,
      payments: sale.payments.map((row) => ({
        ...asPayment(row),
        charge: this.charges.paymentCharge(row),
        payment_link: paymentLinkOf([row]),
        card_installments: this.cardInstallments(row),
      })),
      cost_cents: shownCost(me, cost),
      profit_cents: me.permissions.includes("costs.view")
        ? sale.total - cost
        : null,
      cancellation: sale.cancellation && {
        ...sale.cancellation,
        refunds: sale.cancellation.refunds.map(asPayment),
      },
      // A sale's fiado (installments) differs from the summary's.
      fiado: this.fiado.saleView(sale, today),
    }
  }

  /** A credit card row's own, or its charge's; a link confirmed by hand has none. */
  private cardInstallments(row: MoneyRow): number | null {
    if (row.method !== "credit_card") return null
    const charge = this.charges.paymentCharge(row)
    return row.card_installments ?? charge?.installments ?? null
  }

  private line(line: StoredLine, me: Viewer): Sale["lines"][number] {
    const unit = this.store.unitByCode(line.code)
    const { variant, lot } = this.store.unitLine(unit)
    return {
      code: line.code,
      variant,
      lot,
      unit_price_cents: line.priceCents,
      unit_cost_cents: shownCost(me, unit.costCents),
      returned: line.returned,
    }
  }
}

/** The link among `rows`: a link's sale has that one payment. */
function paymentLinkOf(rows: readonly MoneyRow[]): PaymentLinkRef | null {
  const id = rows.find((row) => row.payment_link_id)?.payment_link_id
  return id ? { id } : null
}

/** A stored row as the API returns it (rows were checked on the way in). */
function asPayment(row: MoneyRow): PaymentView {
  const method = PAYMENT_VIEWS.find((view) => view === row.method)
  if (!method)
    throw new Error(`FakeSalesApi stored an unknown method ${row.method}`)
  return { method, amount_cents: row.amount_cents }
}

import { HttpResponse, type HttpHandler } from "msw"

import { problem } from "@/testing/fake-http"
import { addDays, foldText, shownCost } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import {
  localDay,
  needsReports,
  REPORT_PAGE_SIZE,
  reportPage,
  reportPeriod,
  reportStores,
  total,
  within,
} from "@/testing/fake-report-rules"
import type {
  SalesCall,
  SalesCustomerRoutes,
  SalesOn,
} from "@/testing/fake-sales-customers"
import type { SalesFiadoBook } from "@/testing/fake-sales-fiado"
import {
  lineShares,
  monthPeriods,
  ORDERS,
  ranked,
  soldTotals,
  type SoldUnit,
} from "@/testing/fake-sales-figures"
import type { StoredSale } from "@/testing/fake-sales-views"
import type {
  FiadoCustomer,
  MethodReceived,
  NamedRef,
  PeriodFigures,
  Received,
  ReportPeriod,
  RunningLowItem,
} from "@/types/api"

// `GET /reports/month|sales-by-brand|sales-by-product|fiado|running-low` of
// FakeSalesApi (apps/api sales `month_report.rs`, `sales_ranking.rs`,
// `fiado_report.rs`, `running_low.rs`, migration 0035): added up from the
// sales, installments and payments the other routes keep, by the day they
// happened, in the stores the caller reaches.

const RECEIVED_BY = ["cash", "pix", "debit_card", "credit_card"] as const

const RESTOCK_DAYS = 60
const DUE_SOON_DAYS = 7

type Stores = ReadonlySet<string>

/** What puts a debtor in order: the oldest late day, else the next one. */
function firstDue(row: FiadoCustomer): string {
  return row.oldest_due_on ?? row.next_due_on ?? ""
}

function unitsLeft(row: RunningLowItem): number {
  return row.available_units + row.incoming_units
}

export class SalesReportRoutes {
  pageSize = REPORT_PAGE_SIZE
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes
  private readonly sales: () => readonly StoredSale[]
  private readonly fiado: SalesFiadoBook

  constructor(
    store: InventoryStore,
    customers: SalesCustomerRoutes,
    book: { sales: () => readonly StoredSale[]; fiado: SalesFiadoBook }
  ) {
    this.store = store
    this.customers = customers
    this.sales = book.sales
    this.fiado = book.fiado
  }

  handlers(on: SalesOn): HttpHandler[] {
    return [
      on("get", "/reports/month", "monthReport", (c) => this.month(c)),
      on("get", "/reports/sales-by-brand", "salesByBrand", (c) =>
        this.byBrand(c)
      ),
      on("get", "/reports/sales-by-product", "salesByProduct", (c) =>
        this.byProduct(c)
      ),
      on("get", "/reports/fiado", "fiadoReport", (c) => this.owing(c)),
      on("get", "/reports/running-low", "runningLow", (c) =>
        this.runningLow(c)
      ),
    ]
  }

  private soldIn(period: ReportPeriod, stores: Stores): StoredSale[] {
    return this.sales().filter(
      (s) => stores.has(s.storeId) && within(period, s.soldOn)
    )
  }

  private unitsSoldIn(period: ReportPeriod, stores: Stores): SoldUnit[] {
    return this.soldIn(period, stores)
      .filter((sale) => sale.status === "completed")
      .flatMap((sale) => {
        const shares = lineShares(sale)
        return sale.lines.map((line, index) => {
          const unit = this.store.unitByCode(line.code)
          return {
            variant: this.store.unitLine(unit).variant,
            storeId: sale.storeId,
            net: shares[index] ?? 0,
            cost: unit.costCents,
          }
        })
      })
  }

  // --- the month

  private month(call: SalesCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const thisMonth = call.today.slice(0, 7)
    const month = call.query.get("month") ?? thisMonth
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      return problem(
        422,
        `month ${JSON.stringify(month)} is not in YYYY-MM form`
      )
    if (month > thisMonth || month < "2000-01")
      return problem(
        422,
        `month is ${month}; it must be between 2000-01 and ${thisMonth} (this month)`
      )
    const { finished, current, previous } = monthPeriods(month, call.today)
    const standing = this.sales()
      .filter((s) => s.status === "completed" && stores.has(s.storeId))
      .map((s) => s.soldOn)
      .toSorted()
    const today = this.figures(
      call,
      { from: call.today, to: call.today },
      stores
    )
    return HttpResponse.json({
      month,
      finished,
      current: this.figures(call, current, stores),
      previous: this.figures(call, previous, stores),
      first_sale_on: standing[0] ?? null,
      today: {
        on: call.today,
        sold_cents: today.sold_cents,
        sale_count: today.sale_count,
      },
    })
  }

  private figures(
    call: SalesCall,
    period: ReportPeriod,
    stores: Stores
  ): PeriodFigures {
    const made = this.soldIn(period, stores)
    const standing = made.filter((sale) => sale.status === "completed")
    const sold = total(standing, (sale) => sale.total)
    const cost = total(this.unitsSoldIn(period, stores), (unit) => unit.cost)
    return {
      period,
      sold_cents: sold,
      sale_count: standing.length,
      cancelled_count: made.length - standing.length,
      profit_cents: shownCost(call.me, sold - cost),
      received: this.received(period, stores),
    }
  }

  /** Paid with the sales (cancelled later too) + fiado paid − given back. */
  private received(period: ReportPeriod, stores: Stores): Received {
    const by_method = RECEIVED_BY.map((method): MethodReceived => {
      const from_sales_cents = total(
        this.soldIn(period, stores).flatMap((sale) => sale.payments),
        (row) => (row.method === method ? row.amount_cents : 0)
      )
      const from_fiado_cents = total(this.fiado.payments, (paid) =>
        paid.method === method &&
        stores.has(paid.storeId) &&
        within(period, paid.receivedOn)
          ? paid.amount
          : 0
      )
      const refunded_cents = total(
        this.sales()
          .filter((sale) => stores.has(sale.storeId))
          .flatMap(({ cancellation }) =>
            cancellation && within(period, localDay(cancellation.at))
              ? cancellation.refunds
              : []
          ),
        (row) => (row.method === method ? row.amount_cents : 0)
      )
      return {
        method,
        total_cents: from_sales_cents + from_fiado_cents - refunded_cents,
        from_sales_cents,
        from_fiado_cents,
        refunded_cents,
      }
    })
    const cards = by_method.filter(({ method }) => method.endsWith("_card"))
    return {
      total_cents: total(by_method, (m) => m.total_cents),
      from_sales_cents: total(by_method, (m) => m.from_sales_cents),
      from_fiado_cents: total(by_method, (m) => m.from_fiado_cents),
      refunded_cents: total(by_method, (m) => m.refunded_cents),
      by_card_cents: total(
        cards,
        (m) => m.from_sales_cents + m.from_fiado_cents
      ),
      by_method,
    }
  }

  // --- rankings: dates, then the order's permission, then cursor and store

  private ranking(call: SalesCall) {
    const denied = needsReports(call)
    if (denied) return denied
    const period = reportPeriod(call.query)
    if (period instanceof Response) return period
    const asked = call.query.get("order_by") ?? "net"
    const order = ORDERS.find((o) => o === asked)
    if (!order)
      return problem(422, `query: unknown variant \`${asked}\`, order_by`)
    if (order === "profit" && !call.me.permissions.includes("costs.view"))
      return problem(403, "missing permission costs.view")
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    return { order, units: this.unitsSoldIn(period, stores) }
  }

  private byBrand(call: SalesCall): Response {
    const ranking = this.ranking(call)
    if (ranking instanceof Response) return ranking
    const { order, units } = ranking
    const rows = ranked(units, order, (unit) => {
      const brand: NamedRef | null = unit.variant.product.brand ?? null
      // "~" sorts after every letter: no brand comes last among equals.
      return { id: brand?.id ?? "", name: brand?.name ?? "~", brand }
    })
    return HttpResponse.json({
      total: soldTotals(call, units),
      items: rows.map(({ of, units: sold }) => ({
        brand: of.brand,
        sold: soldTotals(call, sold),
      })),
    })
  }

  private byProduct(call: SalesCall): Response {
    const ranking = this.ranking(call)
    if (ranking instanceof Response) return ranking
    const { order, units } = ranking
    const rows = ranked(units, order, ({ variant }) => ({
      id: variant.id,
      name: `${variant.product.name} ${variant.label ?? ""}`,
      variant,
    }))
    const page = reportPage(rows, call.query, { size: this.pageSize, order })
    if (page instanceof Response) return page
    return HttpResponse.json({
      total: soldTotals(call, units),
      items: page.items.map(({ of, units: sold }) => ({
        variant: of.variant,
        sold: soldTotals(call, sold),
      })),
      next_cursor: page.next_cursor,
    })
  }

  // --- fiado: every customer who owes, late first

  private owing(call: SalesCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const dueSoon = {
      from: call.today,
      to: addDays(call.today, DUE_SOON_DAYS - 1),
    }
    const open = this.openInstallments(stores)
    const rows = [...new Set(open.map((i) => i.customerId))]
      .flatMap((id) =>
        this.debtor(
          id,
          open.filter((i) => i.customerId === id),
          call.today
        )
      )
      .toSorted((a, b) => {
        const late = Number(b.late_cents > 0) - Number(a.late_cents > 0)
        return (
          late ||
          firstDue(a).localeCompare(firstDue(b)) ||
          a.customer.id.localeCompare(b.customer.id)
        )
      })
    const page = reportPage(rows, call.query, { size: this.pageSize })
    if (page instanceof Response) return page
    return HttpResponse.json({
      balance_cents: total(rows, (row) => row.balance_cents),
      late_cents: total(rows, (row) => row.late_cents),
      due_soon: dueSoon,
      due_soon_cents: total(open, (i) =>
        within(dueSoon, i.dueOn) ? i.owed : 0
      ),
      ...page,
    })
  }

  private openInstallments(stores: Stores) {
    return this.fiado.installments
      .filter((i) => !i.voided && stores.has(i.storeId))
      .map((i) => ({
        ...i,
        owed:
          i.amount -
          total(this.fiado.allocations, (a) =>
            a.saleId === i.saleId && a.number === i.number ? a.amount : 0
          ),
      }))
      .filter((i) => i.owed > 0)
  }

  private debtor(
    customerId: string,
    open: ReadonlyArray<{ dueOn: string; owed: number }>,
    today: string
  ): FiadoCustomer[] {
    const customer = this.customers.find(customerId)
    if (!customer) return []
    const late = open.filter((i) => i.dueOn < today)
    const days = open.map((i) => i.dueOn).toSorted()
    const oldest = days.find((day) => day < today) ?? null
    return [
      {
        customer: { id: customer.id, name: customer.name },
        phone: customer.phone,
        balance_cents: total(open, (i) => i.owed),
        late_cents: total(late, (i) => i.owed),
        late_installments: late.length,
        oldest_due_on: oldest,
        days_late:
          oldest === null
            ? 0
            : (Date.parse(today) - Date.parse(oldest)) / 86_400_000,
        next_due_on: days.find((day) => day >= today) ?? null,
      },
    ]
  }

  // --- running low: 2 or more sold in 60 days, at most half of it left

  private runningLow(call: SalesCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const period = {
      from: addDays(call.today, 1 - RESTOCK_DAYS),
      to: call.today,
    }
    const groups = new Map<string, SoldUnit[]>()
    for (const unit of this.unitsSoldIn(period, stores)) {
      const key = `${unit.variant.id} ${unit.storeId}`
      groups.set(key, [...(groups.get(key) ?? []), unit])
    }
    const rows = [...groups.values()]
      .flatMap((units) => this.restock(units, call.today))
      .filter(
        (row) => row.sold_units >= 2 && unitsLeft(row) * 2 <= row.sold_units
      )
      .toSorted(
        (a, b) =>
          unitsLeft(a) * b.sold_units - unitsLeft(b) * a.sold_units ||
          b.sold_units - a.sold_units ||
          foldText(a.variant.product.name).localeCompare(
            foldText(b.variant.product.name)
          ) ||
          a.variant.id.localeCompare(b.variant.id) ||
          a.store.id.localeCompare(b.store.id)
      )
    const page = reportPage(rows, call.query, { size: this.pageSize })
    if (page instanceof Response) return page
    return HttpResponse.json({ period, ...page })
  }

  private restock(units: readonly SoldUnit[], today: string): RunningLowItem[] {
    const [first] = units
    const store = this.store.stores.find((s) => s.id === first?.storeId)
    if (!first || !store || store.archived) return []
    const same = this.store.units.filter(
      (u) => u.variantId === first.variant.id
    )
    const sellable = same.filter((u) => {
      const expiresOn = this.store.lot(u.lotId).expires_on
      return (
        u.status === "in_stock" &&
        u.storeId === store.id &&
        (expiresOn == null || expiresOn >= today)
      )
    })
    return [
      {
        variant: first.variant,
        store: { id: store.id, name: store.name },
        sold_units: units.length,
        available_units: sellable.length,
        incoming_units: same.filter(
          (u) => this.store.openTransferOf(u)?.toStoreId === store.id
        ).length,
      },
    ]
  }
}

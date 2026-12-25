import { HttpResponse, type HttpHandler } from "msw"

import { foldText, shownCost } from "@/testing/fake-inventory-rules"
import type { InventoryStore, StoredUnit } from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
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
  ExpiringLot,
  ExpiringUnits,
  ExpiryGroup,
  NamedRef,
  StockWorth,
  UnitsWorth,
  WriteOffReason,
  WrittenOffUnits,
} from "@/types/api"

// `GET /reports/expiring|stock-value|losses` of FakeInventoryApi (apps/api
// inventory `app/expiring.rs`, `stock_value.rs`, `losses.rs`): over the
// units the other routes move, in the stores the caller reaches; a cost
// only with `costs.view`.

const EXPIRY_GROUPS: ReadonlyArray<{ group: ExpiryGroup; until: number }> = [
  { group: "expired", until: -1 },
  { group: "within_30_days", until: 30 },
  { group: "within_60_days", until: 60 },
  { group: "within_90_days", until: 90 },
]

const REASONS: ReadonlyArray<{ reason: WriteOffReason; isLoss: boolean }> = [
  { reason: "damaged", isLoss: true },
  { reason: "expired", isLoss: true },
  { reason: "gift", isLoss: false },
  { reason: "own_use", isLoss: false },
  { reason: "lost", isLoss: true },
  { reason: "other", isLoss: true },
]

type Placed = {
  unit: StoredUnit
  storeId: string
  brand: NamedRef | null
  part: keyof StockWorth
  price: number
}

function daysUntil(today: string, day: string): number {
  return Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)
}

export class InventoryReportRoutes {
  pageSize = REPORT_PAGE_SIZE
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("get", "/reports/expiring", "expiringReport", (c) => this.expiring(c)),
      on("get", "/reports/stock-value", "stockValueReport", (c) =>
        this.stockValue(c)
      ),
      on("get", "/reports/losses", "lossesReport", (c) => this.losses(c)),
    ]
  }

  // --- expiring: in stock only, per lot and store, the soonest first

  private expiring(call: InventoryCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const lots = this.expiringLots(call, stores)
    const page = reportPage(lots, call.query, { size: this.pageSize })
    if (page instanceof Response) return page
    return HttpResponse.json({
      today: call.today,
      groups: EXPIRY_GROUPS.map(({ group }) => ({
        group,
        total: addUp(
          lots.filter((lot) => lot.group === group).map((lot) => lot.stock)
        ),
      })),
      ...page,
    })
  }

  private expiringLots(
    call: InventoryCall,
    stores: ReadonlySet<string>
  ): ExpiringLot[] {
    const places = new Map<string, StoredUnit[]>()
    for (const unit of this.store.units) {
      if (unit.status !== "in_stock" || !stores.has(unit.storeId ?? ""))
        continue
      const key = `${unit.lotId} ${unit.storeId}`
      places.set(key, [...(places.get(key) ?? []), unit])
    }
    return [...places.values()]
      .flatMap((units) => this.expiringLot(call, units))
      .toSorted(
        (a, b) =>
          a.days_left - b.days_left ||
          nameOf(a).localeCompare(nameOf(b)) ||
          a.lot.id.localeCompare(b.lot.id) ||
          a.store.id.localeCompare(b.store.id)
      )
  }

  private expiringLot(
    call: InventoryCall,
    units: readonly StoredUnit[]
  ): ExpiringLot[] {
    const [unit] = units
    if (!unit) return []
    const { variant, lot } = this.store.unitLine(unit)
    const store = this.store.storeRef(unit.storeId)
    if (lot.expires_on == null || store === null) return []
    const days = daysUntil(call.today, lot.expires_on)
    const place = EXPIRY_GROUPS.find(({ until }) => days <= until)
    if (!place) return []
    const stock: ExpiringUnits = {
      units: units.length,
      reserved_units: units.filter(
        ({ code }) => this.store.reservedBy(code) !== null
      ).length,
      cost_cents: shownCost(
        call.me,
        total(units, (u) => u.costCents)
      ),
    }
    return [{ group: place.group, days_left: days, variant, lot, store, stock }]
  }

  // --- stock value: in stock, or on the way (the destination's, at its price)

  private stockValue(call: InventoryCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const placed = this.store.units.flatMap((unit) =>
      this.placed(unit, stores, call.today)
    )
    const worth = (rows: readonly Placed[]) => worthOf(call, rows)
    const storeRows = [...stores]
      .flatMap((id) => this.store.storeRef(id) ?? [])
      .toSorted((a, b) => foldText(a.name).localeCompare(foldText(b.name)))
      .map((store) => ({
        store,
        rows: placed.filter((row) => row.storeId === store.id),
      }))
    const brands = new Map(placed.map(({ brand }) => [brand?.id, brand]))
    const brandRows = [...brands.values()]
      .toSorted((a, b) => {
        if (a === null || b === null) return a === null ? 1 : -1
        return foldText(a.name).localeCompare(foldText(b.name))
      })
      .map((brand) => ({
        brand,
        rows: placed.filter((row) => row.brand?.id === brand?.id),
      }))
    return HttpResponse.json({
      total: worth(placed),
      by_store: storeRows
        .filter(({ rows }) => rows.length > 0)
        .map(({ store, rows }) => ({ store, worth: worth(rows) })),
      by_brand: brandRows.map(({ brand, rows }) => ({
        brand,
        worth: worth(rows),
      })),
    })
  }

  private placed(
    unit: StoredUnit,
    stores: ReadonlySet<string>,
    today: string
  ): Placed[] {
    const transfer = this.store.openTransferOf(unit)
    const inStock = unit.status === "in_stock"
    const storeId = transfer
      ? transfer.toStoreId
      : inStock
        ? unit.storeId
        : null
    if (storeId === null || !stores.has(storeId)) return []
    const { variant, lot } = this.store.unitLine(unit)
    const expired = lot.expires_on != null && lot.expires_on < today
    return [
      {
        unit,
        storeId,
        brand: variant.product.brand ?? null,
        part: transfer ? "in_transit" : expired ? "expired" : "sellable",
        price: this.store.effectivePrice(storeId, unit.variantId),
      },
    ]
  }

  // --- losses: write-offs by the day they were made, and by reason

  private losses(call: InventoryCall): Response {
    const denied = needsReports(call)
    if (denied) return denied
    const period = reportPeriod(call.query)
    if (period instanceof Response) return period
    const stores = reportStores(call, this.store)
    if (stores instanceof Response) return stores
    const lost = this.store.units.flatMap((unit) => {
      const move = unit.history.findLast((m) => m.kind === "written_off")
      const counts =
        unit.status === "written_off" &&
        move?.reason != null &&
        stores.has(move.from_store?.id ?? "") &&
        within(period, localDay(move.at))
      return counts && move.reason ? [{ unit, reason: move.reason }] : []
    })
    const sum = (counts: (reason: WriteOffReason) => boolean) => {
      const units = lost.filter(({ reason }) => counts(reason))
      const answer: WrittenOffUnits = {
        units: units.length,
        cost_cents: shownCost(
          call.me,
          total(units, ({ unit }) => unit.costCents)
        ),
      }
      return answer
    }
    const isLoss = (reason: WriteOffReason) =>
      REASONS.some((r) => r.reason === reason && r.isLoss)
    return HttpResponse.json({
      period,
      lost: sum(isLoss),
      given_or_used: sum((reason) => !isLoss(reason)),
      reasons: REASONS.map((row) => ({
        reason: row.reason,
        is_loss: row.isLoss,
        total: sum((reason) => reason === row.reason),
      })),
    })
  }
}

function nameOf({ variant }: ExpiringLot): string {
  return foldText(`${variant.product.name} ${variant.label ?? ""}`)
}

/** A group's totals; hidden costs stay hidden. */
function addUp(rows: readonly ExpiringUnits[]): ExpiringUnits {
  const hidden = rows.some((row) => row.cost_cents === null)
  return {
    units: total(rows, (row) => row.units),
    reserved_units: total(rows, (row) => row.reserved_units),
    cost_cents: hidden ? null : total(rows, (row) => row.cost_cents ?? 0),
  }
}

function worthOf(call: InventoryCall, rows: readonly Placed[]): StockWorth {
  const part = (name: keyof StockWorth): UnitsWorth => {
    const units = rows.filter((row) => row.part === name)
    return {
      units: units.length,
      cost_cents: shownCost(
        call.me,
        total(units, ({ unit }) => unit.costCents)
      ),
      price_cents: total(units, (row) => row.price),
      unpriced_units: units.filter((row) => row.price === 0).length,
    }
  }
  return {
    sellable: part("sellable"),
    expired: part("expired"),
    in_transit: part("in_transit"),
  }
}

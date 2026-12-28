import type { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { problem } from "@/testing/fake-http"
import { fakeUnitCode, foldText } from "@/testing/fake-inventory-rules"
import { seededRandom } from "@/testing/seeded-random"
import type {
  Entry,
  Lot,
  Movement,
  Store,
  StoreRef,
  TransferUnitState,
  UnexpectedWhy,
  UnitDetail,
  UnitLine,
  UnitStatusView,
  UserRef,
  VariantRef,
} from "@/types/api"
import type { NamedRef } from "@/types/api"

// The in-memory state behind FakeInventoryApi and the views the API builds
// from it. HTTP lives in fake-inventory-api.ts (stores, prices),
// fake-inventory-stock.ts (entries, units, views), fake-inventory-write-offs.ts,
// fake-inventory-transfers.ts and fake-inventory-counts.ts.

export type StoredStore = {
  id: string
  name: string
  archived: boolean
  members: Set<string>
}

export type StoredUnit = {
  code: string
  variantId: string
  lotId: string
  storeId: string | null
  status: UnitStatusView
  costCents: number
  receivedAt: string
  history: Movement[]
  /** The unit's last transfer (kept after it arrived, like the API's). */
  transferId?: string | null
}

export type StoredTransfer = {
  id: string
  key: string
  status: "in_transit" | "completed"
  fromStoreId: string
  toStoreId: string
  note: string | null
  createdAt: string
  createdBy: UserRef
  completedAt: string | null
  completedBy: UserRef | null
  missing: "return" | "lost" | null
  /** One line per unit sent, by code. */
  lines: Array<{ code: string; state: TransferUnitState }>
}

/** found, missing, or why a scanned unit isn't one the store should hold. */
export type CountPlace = "found" | "missing" | UnexpectedWhy

export type StoredCount = {
  id: string
  key: string
  storeId: string
  status: "open" | "closed"
  note: string | null
  createdAt: string
  createdBy: UserRef
  closedAt: string | null
  closedBy: UserRef | null
  closing: { missing: "write_off" | "keep"; bring_here: boolean } | null
  /** Codes scanned, in order, once each. */
  scans: string[]
  /** Recorded when the count closed (a closed count reads as it closed). */
  lines: Array<{ code: string; place: CountPlace }> | null
}

// Why a unit can't be taken by a document (apps/api inventory domain
// status.rs); in stock elsewhere is "in another store".
const UNAVAILABLE: Partial<Record<UnitStatusView, string>> = {
  sold: "already sold",
  written_off: "already written off",
  in_transit: "in transit between stores",
}

export type Person = { id: string; display_name: string; email: string }

/** A catalog variant as the inventory sees it: its ref and default price. */
export type CatalogVariant = { ref: VariantRef; defaultPriceCents: number }

/** A recorded write-off, as its key's replays need it. */
export type StoredWriteOff = {
  id: string
  key: string
  storeId: string
  reason: string
  note: string | null
  codes: string[]
}

export class InventoryStore {
  /** The API from before it compared a used key's request (`fake-used-key.ts`). */
  ignoresOtherRequests = false
  readonly stores: StoredStore[] = []
  readonly owners = new Set<string>()
  readonly people = new Map<string, Person>()
  readonly lots: Array<Lot & { variantId: string }> = []
  readonly units: StoredUnit[] = []
  readonly entries: Entry[] = []
  readonly entryKeys = new Map<string, string>()
  readonly writeOffs: StoredWriteOff[] = []
  readonly transfers: StoredTransfer[] = []
  readonly counts: StoredCount[] = []
  /** `${storeId}:${variantId}` → override in cents. */
  readonly prices = new Map<string, number>()
  readonly priceHistory: Array<{
    storeId: string
    variantId: string
    cents: number | null
  }> = []
  /** Variants the catalog doesn't have (tests without a FakeCatalogApi). */
  readonly extraVariants = new Map<string, CatalogVariant>()
  private readonly random = seededRandom(7)
  private counter = 0
  private readonly catalog: FakeCatalogApi | undefined

  /**
   * Why a payment link reserves the unit now ("reserved by a payment link
   * until …Z"), or null; `FakeSalesApi`'s links answer (`exceptLink`: the
   * one selling it).
   */
  reservedBy: (code: string, exceptLink?: string) => string | null = () => null

  constructor(catalog?: FakeCatalogApi) {
    this.catalog = catalog
  }

  nextId(kind: string): string {
    this.counter += 1
    return `${kind}-${this.counter}`
  }

  newUnitCode(): string {
    for (;;) {
      const code = fakeUnitCode(this.random)
      if (!this.units.some((unit) => unit.code === code)) return code
    }
  }

  /** Owners reach every store; anyone else only the stores they're a member of. */
  canAccess(userId: string, storeId: string): boolean {
    if (this.owners.has(userId)) return true
    const store = this.stores.find((s) => s.id === storeId)
    return store?.members.has(userId) ?? false
  }

  accessibleStores(userId: string): StoredStore[] {
    return this.stores
      .filter((store) => this.canAccess(userId, store.id))
      .toSorted((a, b) => foldText(a.name).localeCompare(foldText(b.name)))
  }

  storeView(store: StoredStore): Store {
    return {
      id: store.id,
      name: store.name,
      archived: store.archived,
      unit_count: this.units.filter(
        (u) => u.storeId === store.id && u.status === "in_stock"
      ).length,
    }
  }

  storeRef(storeId: string | null): StoreRef | null {
    const store = this.stores.find((s) => s.id === storeId)
    return store ? { id: store.id, name: store.name } : null
  }

  variant(id: string): CatalogVariant | null {
    const extra = this.extraVariants.get(id)
    if (extra) return extra
    for (const product of this.catalog?.store.products ?? []) {
      const variant = product.variants.find((v) => v.id === id)
      if (!variant) continue
      const brand = this.catalog?.store.brands.find(
        (b) => b.id === product.brandId
      )
      const ref: VariantRef = {
        id: variant.id,
        label: variant.label,
        product: {
          id: product.id,
          name: product.name,
          brand: brand ? { id: brand.id, name: brand.name } : null,
        },
      }
      return { ref, defaultPriceCents: variant.sale_price_cents }
    }
    return null
  }

  /**
   * The catalog's `product_variants`: every variant of a product of the
   * company, archived ones included; null for a product it doesn't have.
   */
  productVariantIds(productId: string): string[] | null {
    const product = this.catalog?.store.products.find((p) => p.id === productId)
    const extra = [...this.extraVariants.values()]
      .filter((v) => v.ref.product.id === productId)
      .map((v) => v.ref.id)
    const ids = [...(product?.variants.map((v) => v.id) ?? []), ...extra]
    return ids.length > 0 ? ids : null
  }

  effectivePrice(storeId: string, variantId: string): number {
    const override = this.prices.get(`${storeId}:${variantId}`)
    return override ?? this.variant(variantId)?.defaultPriceCents ?? 0
  }

  /** Found or created (lot code and expiry, NULLs not distinct). */
  lotFor(variantId: string, code: string | null, expiresOn: string | null) {
    const found = this.lots.find(
      (lot) =>
        lot.variantId === variantId &&
        lot.code === code &&
        lot.expires_on === expiresOn
    )
    if (found) return found
    const lot = {
      id: this.nextId("lot"),
      variantId,
      code,
      expires_on: expiresOn,
    }
    this.lots.push(lot)
    return lot
  }

  lot(id: string): Lot {
    const lot = this.lots.find((l) => l.id === id)
    if (!lot) throw new Error(`FakeInventoryApi has no lot ${id}`)
    return { id: lot.id, code: lot.code, expires_on: lot.expires_on }
  }

  unitView(unit: StoredUnit, today: string): UnitDetail {
    const lot = this.lot(unit.lotId)
    const variant = this.variant(unit.variantId)
    if (!variant)
      throw new Error(`FakeInventoryApi has no variant ${unit.variantId}`)
    return {
      code: unit.code,
      status: unit.status,
      store: this.storeRef(unit.storeId),
      cost_cents: unit.costCents,
      variant: variant.ref,
      lot,
      expired: lot.expires_on != null && lot.expires_on < today,
      sale_price_cents: unit.storeId
        ? this.effectivePrice(unit.storeId, unit.variantId)
        : variant.defaultPriceCents,
      received_at: unit.receivedAt,
      history: unit.history,
    }
  }

  /** The open transfer a unit in transit travels in. */
  openTransferOf(unit: StoredUnit): StoredTransfer | null {
    if (unit.status !== "in_transit") return null
    const transfer = this.transfers.find((t) => t.id === unit.transferId)
    return transfer?.status === "in_transit" ? transfer : null
  }

  /**
   * The API's unit policies: a unit in a store she reaches; in transit,
   * when she reaches either side of its open transfer.
   */
  unitVisible(userId: string, unit: StoredUnit): boolean {
    const transfer = this.openTransferOf(unit)
    if (transfer)
      return (
        this.canAccess(userId, transfer.fromStoreId) ||
        this.canAccess(userId, transfer.toStoreId)
      )
    return unit.storeId !== null && this.canAccess(userId, unit.storeId)
  }

  /** What `FOR UPDATE` locks: her stores' units, in transit only for the destination. */
  private unitLockable(userId: string, unit: StoredUnit): boolean {
    const transfer = this.openTransferOf(unit)
    if (transfer) return this.canAccess(userId, transfer.toStoreId)
    return unit.storeId !== null && this.canAccess(userId, unit.storeId)
  }

  /**
   * The API's `lock_units` + `explain` for a document taking units from
   * `storeId` ("written off", "transferred"): in request order, a unit she
   * can't see is a 404 and one she sees but can't lock is explained; then,
   * in code order, the first that can't leave is a 409 saying why.
   */
  takeUnits(
    userId: string,
    codes: readonly string[],
    take: { storeId: string; action: string }
  ): StoredUnit[] | Response {
    const units = this.lockUnits(userId, codes, take)
    if (units instanceof Response) return units
    const refused = units
      .toSorted((a, b) => a.code.localeCompare(b.code))
      .find((unit) => this.whyNot(unit, take.storeId) !== null)
    return refused ? problem(409, this.unavailable(refused, take)) : units
  }

  /** The API's `why_not`: status, store, then a reservation. */
  private whyNot(unit: StoredUnit, storeId: string): string | null {
    return whyUnavailable(unit, storeId) ?? this.reservedBy(unit.code)
  }

  private unavailable(
    unit: StoredUnit,
    take: { storeId: string; action: string }
  ): string {
    const why = this.whyNot(unit, take.storeId) ?? "in another store"
    return `unit ${unit.code} can't be ${take.action}: ${why}`
  }

  /**
   * The API's `lock_units` alone, in request order: a unit she can't see
   * is a 404, one she sees but can't lock is explained (409). Sales explain
   * the other refusals later, when they sell (`unitRefusal`).
   */
  lockUnits(
    userId: string,
    codes: readonly string[],
    take: { storeId: string; action: string }
  ): StoredUnit[] | Response {
    const units: StoredUnit[] = []
    for (const code of codes) {
      const unit = this.units.find((u) => u.code === code)
      if (!unit || !this.unitVisible(userId, unit))
        return problem(404, `unit ${code} not found`)
      if (!this.unitLockable(userId, unit))
        return problem(409, this.unavailable(unit, take))
      units.push(unit)
    }
    return units
  }

  /** Appends a movement to the unit's history (the API's trigger). */
  record(
    unit: StoredUnit,
    movement: Omit<Movement, "reason" | "note"> &
      Partial<Pick<Movement, "reason" | "note">>
  ): void {
    unit.history.push({ reason: null, note: null, ...movement })
  }

  unitLine(unit: StoredUnit): UnitLine {
    const variant = this.variant(unit.variantId)
    if (!variant)
      throw new Error(`FakeInventoryApi has no variant ${unit.variantId}`)
    return { code: unit.code, variant: variant.ref, lot: this.lot(unit.lotId) }
  }

  unitByCode(code: string): StoredUnit {
    const unit = this.units.find((u) => u.code === code)
    if (!unit) throw new Error(`FakeInventoryApi has no unit ${code}`)
    return unit
  }

  person(id: string, fallback: NamedRef): Person {
    return (
      this.people.get(id) ?? {
        id,
        display_name: fallback.name,
        email: `${id}@example.com`,
      }
    )
  }
}

/** Why `unit` can't leave `storeId` by its status and store ("already sold", "in another store"). */
export function whyUnavailable(
  unit: StoredUnit,
  storeId: string
): string | null {
  return (
    UNAVAILABLE[unit.status] ??
    (unit.storeId === storeId ? null : "in another store")
  )
}

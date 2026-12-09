import type {
  Entry,
  Lot,
  Movement,
  Store,
  StoreRef,
  UnitDetail,
  UnitStatus,
  VariantRef,
} from "@/features/inventory/types"
import type { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { fakeUnitCode, foldText } from "@/testing/fake-inventory-rules"
import { seededRandom } from "@/testing/seeded-random"
import type { NamedRef } from "@/types/api"

// The in-memory state behind FakeInventoryApi and the views the API builds
// from it. HTTP lives in fake-inventory-api.ts (stores, prices) and
// fake-inventory-stock.ts (entries, units, views, write-offs).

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
  status: UnitStatus
  costCents: number
  receivedAt: string
  history: Movement[]
}

export type Person = { id: string; display_name: string; email: string }

/** A catalog variant as the inventory sees it: its ref and default price. */
export type CatalogVariant = { ref: VariantRef; defaultPriceCents: number }

export class InventoryStore {
  readonly stores: StoredStore[] = []
  readonly owners = new Set<string>()
  readonly people = new Map<string, Person>()
  readonly lots: Array<Lot & { variantId: string }> = []
  readonly units: StoredUnit[] = []
  readonly entries: Entry[] = []
  readonly entryKeys = new Map<string, string>()
  readonly writeOffKeys = new Map<string, unknown>()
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
      expired: lot.expires_on !== null && lot.expires_on < today,
      sale_price_cents: unit.storeId
        ? this.effectivePrice(unit.storeId, unit.variantId)
        : variant.defaultPriceCents,
      received_at: unit.receivedAt,
      history: unit.history,
    }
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

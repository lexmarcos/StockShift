// RECONCILE AT MERGE. The inventory API (stores, store prices, entries,
// units, stock views, write-offs) isn't in apps/api/openapi.json yet: these
// types are written by hand from the shared contract (inventory-contract.md,
// v1 phase A). When the API lands, run `bun run api:types` and turn each
// type below into an alias of the generated DTO
// (`export type Store = Schemas["Store"]`, via `@/types/api`); the zod
// schemas in `api/schemas.ts` are typed against these names, so any field
// the API spells differently fails `tsc -b` right there. This is the only
// file with hand-written inventory API shapes.

/** `{ id, name }` of a store as other DTOs embed it. */
export type StoreRef = { id: string; name: string }

/** `GET /stores`: a store the actor can access. */
export type Store = {
  id: string
  name: string
  archived: boolean
  /** Units in stock there (`in_stock`). */
  unit_count: number
}

export type StoreMember = { id: string; display_name: string; email: string }

/** `GET /stores/{id}/prices`: the effective price of one variant there. */
export type StorePrice = {
  variant_id: string
  sale_price_cents: number
  /** True when the store overrides the catalog's default. */
  overridden: boolean
}

export type BrandRef = { id: string; name: string }

/** A catalog variant as inventory DTOs embed it. */
export type VariantRef = {
  id: string
  /** Null on a simple product (one unnamed variant). */
  label: string | null
  product: { id: string; name: string; brand: BrandRef | null }
}

/** A lot: manufacturer lot code and expiry, both optional. */
export type Lot = {
  id: string
  code: string | null
  /** ISO date (`YYYY-MM-DD`), a calendar day in America/Fortaleza. */
  expires_on: string | null
}

export type PersonRef = { id: string; display_name: string }

export type EntryItem = {
  variant: VariantRef
  lot: Lot
  quantity: number
  unit_cost_cents: number
  /** One code per unit received, for the labels. */
  unit_codes: string[]
}

/** `POST /stock/entries` (201, or 200 on a repeated idempotency key) and `GET /stock/entries/{id}`. */
export type Entry = {
  id: string
  store: StoreRef
  created_at: string
  created_by: PersonRef
  note: string | null
  items: EntryItem[]
}

export type NewEntryItem = {
  variant_id: string
  lot_code?: string | null
  expires_on?: string | null
  quantity: number
  unit_cost_cents: number
}

export type NewEntryRequest = {
  store_id: string
  idempotency_key: string
  note?: string | null
  items: NewEntryItem[]
}

export type UnitStatus = "in_stock" | "in_transit" | "sold" | "written_off"

export type MovementKind =
  | "received"
  | "written_off"
  | "transferred_out"
  | "transferred_in"
  | "sold"
  | "count_adjusted"

export type Movement = {
  kind: MovementKind
  at: string
  by: PersonRef
  from_store: StoreRef | null
  to_store: StoreRef | null
  reference: { kind: string; id: string } | null
  note: string | null
}

/** `GET /stock/units/{code}`. */
export type UnitDetail = {
  code: string
  status: UnitStatus
  store: StoreRef | null
  cost_cents: number
  variant: VariantRef
  lot: Lot
  expired: boolean
  /** Effective in its store (override ?? default). */
  sale_price_cents: number
  received_at: string
  history: Movement[]
}

/** `GET /stock/variants/{id}`. */
export type VariantStock = {
  variant: VariantRef
  stores: Array<{
    store: StoreRef
    sale_price_cents: number
    overridden: boolean
    in_stock: number
    lots: Array<{ lot: Lot; in_stock: number; expired: boolean }>
  }>
}

/** One row of `GET /stock/overview`. */
export type StockOverviewItem = {
  variant: VariantRef
  in_stock: number
  next_expiry: string | null
  stores: Array<{ store_id: string; in_stock: number }>
}

export type StockOverviewPage = {
  items: StockOverviewItem[]
  next_cursor: string | null
}

export type WriteOffReason =
  | "damaged"
  | "expired"
  | "gift"
  | "own_use"
  | "lost"
  | "other"

export type NewWriteOffRequest = {
  idempotency_key: string
  store_id: string
  unit_codes: string[]
  reason: WriteOffReason
  note?: string | null
}

/** `POST /stock/write-offs` → 201. */
export type WriteOff = {
  id: string
  reason: WriteOffReason
  units: Array<{ code: string }>
}

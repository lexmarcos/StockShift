import type { MeResponse } from "@/types/api"

// Shapes shared by FakeInventoryApi and its stock routes (a separate file,
// so the two don't import each other).

export type InventoryRoute =
  | "stores"
  | "createStore"
  | "renameStore"
  | "archiveStore"
  | "unarchiveStore"
  | "members"
  | "setMembers"
  | "userStores"
  | "prices"
  | "setPrice"
  | "clearPrice"
  | "createEntry"
  | "entries"
  | "entry"
  | "unit"
  | "variantStock"
  | "overview"
  | "writeOff"

/**
 * A scripted failure: an API error, no answer at all (`network`), or
 * `lost-response` — the API does the work, then the answer never arrives
 * (what makes idempotency keys necessary).
 */
export type InventoryFailure =
  | { status: number; detail?: string }
  | "network"
  | "lost-response"

/** What a route handler gets. */
export type InventoryCall = {
  body: unknown
  params: Record<string, string>
  query: URLSearchParams
  me: MeResponse
  today: string
}

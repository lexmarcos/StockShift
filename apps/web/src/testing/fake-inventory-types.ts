import type { HttpHandler } from "msw"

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
  | "productStock"
  | "lastCosts"
  | "writeOff"
  | "transfers"
  | "transfer"
  | "createTransfer"
  | "receiveTransfer"
  | "completeTransfer"
  | "transferDestinations"
  | "counts"
  | "count"
  | "createCount"
  | "scanCount"
  | "closeCount"
  | "expiringReport"
  | "stockValueReport"
  | "lossesReport"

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

/** Registers one route of FakeInventoryApi (its failures, holds and session check included). */
export type On = (
  method: "get" | "post",
  path: string,
  route: InventoryRoute,
  answer: (call: InventoryCall) => Response
) => HttpHandler

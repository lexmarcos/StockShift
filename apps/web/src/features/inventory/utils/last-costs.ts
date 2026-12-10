import { z } from "zod"

import {
  readSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { Entry } from "@/types/api"
import { formatAmount } from "@/utils/money"

// The last unit cost typed for each variant on this device, to prefill the
// next entry. The API has no cheap "last cost" read (it would take a scan of
// past entries), so this remembers what was sent from here; another phone
// starts empty. Cost changes with every catalog cycle, so it's only a
// starting value she can change.

const MAX_REMEMBERED = 500
const costsSchema = z.record(z.string(), z.number().int().min(0))

function costsKey(userId: string): string {
  return `stockshift:last-costs:${userId}`
}

/**
 * The remembered cost of `variantId` as the money field shows it ("24,90"),
 * or undefined.
 *
 * @example lastCost(storage, user.user_id, "v-1") // "24,90"
 */
export function lastCost(
  storage: KeyValueStorage,
  userId: string,
  variantId: string
): string | undefined {
  const cents = readSaved(storage, costsKey(userId), costsSchema)?.[variantId]
  return cents === undefined ? undefined : formatAmount(cents)
}

/** Remembers the costs of a recorded entry (the newest 500 variants). */
export function rememberCosts(
  storage: KeyValueStorage,
  userId: string,
  entry: Pick<Entry, "items">
): void {
  const saved = readSaved(storage, costsKey(userId), costsSchema) ?? {}
  for (const item of entry.items) {
    // Without costs.view the API answers null: nothing to remember.
    if (item.unit_cost_cents === null) continue
    delete saved[item.variant.id]
    saved[item.variant.id] = item.unit_cost_cents
  }
  const newest = Object.entries(saved).slice(-MAX_REMEMBERED)
  writeSaved(storage, costsKey(userId), Object.fromEntries(newest))
}

import { z } from "zod"

import {
  readSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { Entry } from "@/types/api"
import { formatAmount } from "@/utils/money"

import { updateItem, type EntryDraft } from "./entry-draft"

// A new line's unit cost starts from the last one recorded. The company's
// (`GET /stock/last-costs`: any phone, any store) is the truth, but it comes
// a moment after the line appears and not at all offline or on a failure;
// so the line is born with the last cost sent from this device (remembered
// here per user) and takes the company's when it answers (`withServerCost`).
// Cost changes with every catalog cycle, so it's only a starting value she
// can change.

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

/**
 * The company's last recorded cost (`cost`, as the money field shows it)
 * for `line`, a line the entry just added with `line.cost` (the phone's
 * memory, or none). Taken only while the line still holds that value, so a
 * cost she typed meanwhile stays; never in a draft awaiting "Tentar de
 * novo"; the same draft back when nothing changes.
 *
 * @example withServerCost(draft, { id: "l2", cost: "39,90" }, "42,90")
 */
export function withServerCost(
  draft: EntryDraft,
  line: { id: string; cost?: string },
  cost: string
): EntryDraft {
  if (draft.uncertain) return draft
  const item = draft.items.find((candidate) => candidate.id === line.id)
  if (!item || item.cost === cost || item.cost !== (line.cost ?? ""))
    return draft
  return updateItem(draft, line.id, { cost })
}

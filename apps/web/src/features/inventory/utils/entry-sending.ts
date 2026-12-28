import { earlierRecordId, mayBeRecorded } from "@/lib/sent-request"
import type { CreateEntryRequest, Entry } from "@/types/api"
import { parseMonthYear } from "@/utils/expiry-month"
import { randomUuid } from "@/utils/random-uuid"

import {
  draftUnitCount,
  type DraftItem,
  type EntryDraft,
  type RecordedLine,
} from "./entry-draft"

// "Registrar entrada" on the draft. It is locked on the device BEFORE the
// request goes out, like a sale (`features/sales/utils/sale-sending.ts`): a
// reload, a closed screen or another tab finds it waiting for an answer, and
// only the same request goes out again.

/** The draft as its entry goes out. @example change(askingEntry) */
export function askingEntry(draft: EntryDraft): EntryDraft {
  return { ...draft, uncertain: true }
}

/** What a failed send leaves, besides the error itself. */
export type EntryFailure = {
  error: unknown
  /** An earlier send with this key already had no answer. */
  retry: boolean
  /** The entry the key had already recorded, when it could be read. */
  earlier: Entry | null
}

/**
 * The draft after its entry failed: still locked on the same key while the
 * entry may exist, else free again with a new one. A key that had already
 * recorded another entry: that one is kept to show (`earlier`), and every
 * line stays. Lines are quantities, not labels: nothing tells whether the 3
 * Kaiaks here are the 3 of that entry or 3 more, so only she takes them off
 * (`withoutRecorded`).
 *
 * @example settle(key, (d) => afterEntryFailure(d, failure))
 */
export function afterEntryFailure(
  draft: EntryDraft,
  failure: EntryFailure,
  newKey: () => string = randomUuid
): EntryDraft {
  const { error, retry, earlier } = failure
  const entryId = earlierRecordId(error, "entry")
  if (entryId === null && mayBeRecorded(error, retry)) return draft
  const free = { ...draft, uncertain: false, idempotencyKey: newKey() }
  if (entryId === null) return free
  return {
    ...free,
    earlier: {
      entryId,
      units: earlier && draftUnitCount(earlier),
      lines: earlier?.items.map(recordedLine) ?? [],
    },
  }
}

function recordedLine(item: Entry["items"][number]): RecordedLine {
  return {
    variantId: item.variant.id,
    lotCode: item.lot.code ?? null,
    expiresOn: item.lot.expires_on ?? null,
    quantity: item.quantity,
  }
}

function sameLot(item: DraftItem, line: RecordedLine): boolean {
  const expiry = parseMonthYear(item.expiry)
  return (
    (item.lotCode.trim() || null) === line.lotCode &&
    (expiry.ok ? expiry.expiresOn : null) === line.expiresOn
  )
}

/** Takes up to `line.quantity` units of its variant off `items`, its own lot first. */
function takeOff(items: DraftItem[], line: RecordedLine): DraftItem[] {
  let left = line.quantity
  const taken = new Map<string, number>()
  const mine = items.filter((item) => item.variant.id === line.variantId)
  const byLot = [
    ...mine.filter((item) => sameLot(item, line)),
    ...mine.filter((item) => !sameLot(item, line)),
  ]
  for (const item of byLot) {
    const units = Math.min(left, item.quantity)
    taken.set(item.id, units)
    left -= units
  }
  return items
    .map((item) => ({
      ...item,
      quantity: item.quantity - (taken.get(item.id) ?? 0),
    }))
    .filter((item) => item.quantity > 0)
}

/** She said the units here are others: nothing leaves. @example change(keepRepeated) */
export function keepRepeated(draft: EntryDraft): EntryDraft {
  const { earlier } = draft
  return { ...draft, earlier: earlier && { ...earlier, lines: [] } }
}

/**
 * The draft less what the earlier entry recorded, unit by unit: 5 here and
 * 3 recorded leave 2. Only on her word (see `afterEntryFailure`).
 *
 * @example change(withoutRecorded)
 */
export function withoutRecorded(draft: EntryDraft): EntryDraft {
  const lines = draft.earlier?.lines ?? []
  return { ...keepRepeated(draft), items: lines.reduce(takeOff, draft.items) }
}

function unitsOf(items: DraftItem[], variantId: string): number {
  return draftUnitCount({
    items: items.filter((item) => item.variant.id === variantId),
  })
}

/** What `withoutRecorded` would take off, by variant, in the draft's order. */
export type RepeatedUnits = { item: DraftItem; units: number }

/**
 * The products here that the earlier entry also has, and how many of them
 * (never more than are here): what she decides about.
 *
 * @example repeatedUnits(draft) // [{ item: kaiak, units: 3 }]
 */
export function repeatedUnits(draft: EntryDraft): RepeatedUnits[] {
  const after = withoutRecorded(draft).items
  const firstLines = draft.items.filter(
    (item, index) =>
      draft.items.findIndex((i) => i.variant.id === item.variant.id) === index
  )
  return firstLines
    .map((item) => ({
      item,
      units:
        unitsOf(draft.items, item.variant.id) - unitsOf(after, item.variant.id),
    }))
    .filter(({ units }) => units > 0)
}

/**
 * Whether `entry` is what `request` asked for. Costs only when she sees
 * them (`costs.view`).
 *
 * @example entryMadeBy(request, await getEntry(id))
 */
export function entryMadeBy(
  request: CreateEntryRequest,
  entry: Entry
): boolean {
  return (
    request.store_id === entry.store.id &&
    (request.kind ?? "purchase") === entry.kind &&
    request.items.length === entry.items.length &&
    request.items.every((item, index) => {
      const made = entry.items[index]
      return (
        made !== undefined &&
        item.variant_id === made.variant.id &&
        (item.lot_code ?? null) === (made.lot.code ?? null) &&
        (item.expires_on ?? null) === (made.lot.expires_on ?? null) &&
        item.quantity === made.quantity &&
        (made.unit_cost_cents === null ||
          item.unit_cost_cents === made.unit_cost_cents)
      )
    })
  )
}

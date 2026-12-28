import type { KeyValueStorage } from "@/lib/device-storage"
import type { VariantRef } from "@/types/api"
import { gtin14 } from "@/utils/gtin"
import { randomUuid } from "@/utils/random-uuid"

import {
  addUnits,
  entryIsFullFor,
  loadEntryDraft,
  MAX_ENTRY_ITEMS,
  MAX_ITEM_QUANTITY,
  MAX_MISSED_CODES,
  saveEntryDraft,
  type DraftItem,
  type EntryDraft,
  type MissedCode,
} from "./entry-draft"
import { lastCost } from "./last-costs"

// Codes the entry's scanner read that didn't become lines: kept in the
// draft (so a reload, or the trip to register the product, keeps them)
// with how many times each was read, which is the quantity its line gets
// once the product is found. Codes compare as GTIN-14, like the API: a
// UPC-A and its EAN-13 spelling are one product.

function sameCode(a: string, b: string): boolean {
  return gtin14(a) === gtin14(b)
}

/**
 * How many reads of `code` wait in the draft (0 when none).
 *
 * @example missedReads(draft, "7891000315507") // 3
 */
export function missedReads(draft: EntryDraft, code: string): number {
  return draft.missedCodes.find((m) => sameCode(m.code, code))?.reads ?? 0
}

/**
 * Notes a read of `code` that found no product (`lookupFailed: false`) or
 * got no answer (`true`). `newReads` is 1 for a read, 0 for "Buscar de
 * novo" (the same reads, asked again).
 *
 * @example recordMiss(draft, "4006381333931", { lookupFailed: false, newReads: 1 })
 */
export function recordMiss(
  draft: EntryDraft,
  code: string,
  outcome: { lookupFailed: boolean; newReads: number }
): EntryDraft {
  const known = draft.missedCodes.find((m) => sameCode(m.code, code))
  if (!known && draft.missedCodes.length >= MAX_MISSED_CODES) return draft
  // The first spelling read stays (the one she sees in the list).
  const missed: MissedCode = {
    code: known?.code ?? code,
    reads: (known?.reads ?? 0) + outcome.newReads,
    lookupFailed: outcome.lookupFailed,
  }
  if (missed.reads === 0) return draft
  return {
    ...draft,
    missedCodes: known
      ? draft.missedCodes.map((m) => (sameCode(m.code, code) ? missed : m))
      : [...draft.missedCodes, missed],
  }
}

/**
 * "Tirar da lista": she set the item aside, or won't register it now.
 *
 * @example forgetMissedCode(draft, "4006381333931")
 */
export function forgetMissedCode(draft: EntryDraft, code: string): EntryDraft {
  return {
    ...draft,
    missedCodes: draft.missedCodes.filter((m) => !sameCode(m.code, code)),
  }
}

/**
 * A lookup of `code` found `variant`: its line gets this read (`newReads`)
 * plus every earlier read of the code, and the code leaves the missed
 * list. Unchanged when the entry is full: the scanner says so, and earlier
 * reads of the code stay in the list. With the entry already on its way,
 * the read waits there too, for the next one ("Buscar de novo").
 *
 * @example addFoundCode(draft, kaiak, "7891000315507", 1, { id: "l3" })
 */
export function addFoundCode(
  draft: EntryDraft,
  variant: VariantRef,
  code: string,
  newReads: number,
  line: { id: string; cost?: string }
): EntryDraft {
  if (draft.uncertain)
    return recordMiss(draft, code, { lookupFailed: true, newReads })
  if (entryIsFullFor(draft, variant.id)) return draft
  const units = newReads + missedReads(draft, code)
  if (units === 0) return forgetMissedCode(draft, code)
  return forgetMissedCode(addUnits(draft, variant, units, line), code)
}

/**
 * A registered line's own values, asked on "Produto novo" (the quantity
 * starts at the code's reads there).
 */
export type RegisteredLineValues = Pick<
  DraftItem,
  "quantity" | "cost" | "expiry" | "lotCode"
>

/** What bringing a registered product into the entry did. */
export type RegisteredOutcome = "added" | "present" | "full" | "locked"

/**
 * The line "Produto novo" asked for, with its own values; the code (if
 * any) leaves "Sem cadastro". A variant that already has a line keeps it
 * as it is, so a second run (a reload, "Usar este produto" twice) changes
 * nothing.
 */
function addRegisteredLine(
  draft: EntryDraft,
  variant: VariantRef,
  code: string | null,
  line: { id: string; values: RegisteredLineValues }
): EntryDraft {
  const settled = code === null ? draft : forgetMissedCode(draft, code)
  if (draft.items.some((item) => item.variant.id === variant.id)) return settled
  if (draft.items.length >= MAX_ENTRY_ITEMS) return draft
  const item: DraftItem = {
    ...line.values,
    id: line.id,
    variant,
    quantity: Math.min(Math.max(line.values.quantity, 1), MAX_ITEM_QUANTITY),
  }
  return { ...settled, items: [...settled.items, item] }
}

/**
 * A product registered from the entry comes back as a line. With `values`
 * (from "Produto novo") the line takes them. Otherwise, with `code` still
 * missed, it brings that code's reads; without (registered from the
 * search, the Produtos tab, or the code was dealt with already) one unit,
 * only when the variant has no line yet. So applying it twice changes
 * nothing the second time, and a draft awaiting "Tentar de novo" is never
 * touched.
 *
 * @example addRegisteredVariant(draft, kaiak, "7891000315507", { id: "l4" })
 * @example addRegisteredVariant(draft, batom, code, { id: "l5", values: { quantity: 2, cost: "24,90", expiry: "03/28", lotCode: "" } })
 */
export function addRegisteredVariant(
  draft: EntryDraft,
  variant: VariantRef,
  code: string | null,
  line: { id: string; cost?: string; values?: RegisteredLineValues }
): EntryDraft {
  if (draft.uncertain) return draft
  if (line.values)
    return addRegisteredLine(draft, variant, code, {
      id: line.id,
      values: line.values,
    })
  if (code !== null && missedReads(draft, code) > 0)
    return addFoundCode(draft, variant, code, 0, line)
  if (draft.items.some((item) => item.variant.id === variant.id)) return draft
  return addUnits(draft, variant, 1, line)
}

function registeredOutcome(
  before: EntryDraft,
  after: EntryDraft,
  variantId: string
): RegisteredOutcome {
  if (before.uncertain) return "locked"
  if (before.items.some((item) => item.variant.id === variantId))
    return "present"
  return after.items.some((item) => item.variant.id === variantId)
    ? "added"
    : "full"
}

/**
 * Brings a registered product into the entry saved on this device
 * (`addRegisteredVariant`): the entry screen isn't open meanwhile, and
 * reads the draft back when it opens. Run before going back to it;
 * running it twice changes nothing the second time. Says what it did.
 *
 * @example addRegisteredToSavedEntry(deviceStorage(), user.user_id, kaiak, "7891000315507") // "added"
 */
export function addRegisteredToSavedEntry(
  storage: KeyValueStorage,
  userId: string,
  variant: VariantRef,
  code: string | null,
  values?: RegisteredLineValues
): RegisteredOutcome {
  const draft = loadEntryDraft(storage, userId)
  const line = {
    id: randomUuid(),
    cost: lastCost(storage, userId, variant.id),
    values,
  }
  const next = addRegisteredVariant(draft, variant, code, line)
  if (next !== draft) saveEntryDraft(storage, userId, next)
  return registeredOutcome(draft, next, variant.id)
}

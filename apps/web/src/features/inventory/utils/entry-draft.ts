import { z } from "zod"

import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { VariantRef } from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import { variantRefSchema } from "../api/schemas"

// The entry being typed ("Dar entrada"), kept on the device after every
// change so a reload, a call or a trip to "Cadastrar produto" never loses a
// half-typed order. The idempotency key is born with the draft and lives as
// long as it does: every submit of this draft (including retries after a
// network error) sends the same key, so the API records it once.

/** The API's limits (contract: 1..100 items, quantity 1..500). */
export const MAX_ENTRY_ITEMS = 100
export const MAX_ITEM_QUANTITY = 500

export type DraftItem = {
  /** Local id of the line (the same variant can have several lots). */
  id: string
  variant: VariantRef
  lotCode: string
  /** `YYYY-MM-DD`, or "" for no expiry. */
  expiresOn: string
  quantity: number
  /** As typed ("39,90"); turned into cents on submit. */
  cost: string
}

export type EntryDraft = {
  idempotencyKey: string
  storeId: string | null
  items: DraftItem[]
  /**
   * A submit got no answer (network, 5xx): the entry may already exist. The
   * draft stays locked to "Tentar de novo" with the same key until an answer
   * settles it, so an edit can't be mistaken for what was recorded.
   */
  uncertain: boolean
}

const draftItemSchema: z.ZodType<DraftItem> = z.object({
  id: z.string(),
  variant: variantRefSchema,
  lotCode: z.string(),
  expiresOn: z.string(),
  quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
  cost: z.string(),
})

const entryDraftSchema: z.ZodType<EntryDraft> = z.object({
  idempotencyKey: z.string().min(1),
  storeId: z.string().nullable(),
  items: z.array(draftItemSchema).max(MAX_ENTRY_ITEMS),
  uncertain: z.boolean(),
})

/** One draft per person on a device (a shared phone keeps them apart). */
export function entryDraftKey(userId: string): string {
  return `stockshift:entry-draft:${userId}`
}

/** @example newEntryDraft() // { idempotencyKey: "3b24…", storeId: null, items: [], uncertain: false } */
export function newEntryDraft(newKey: () => string = randomUuid): EntryDraft {
  return {
    idempotencyKey: newKey(),
    storeId: null,
    items: [],
    uncertain: false,
  }
}

/**
 * Where an entry opened on the screen starts: one with no lines yet goes
 * to the current store; one with lines (or awaiting "Tentar de novo")
 * keeps the store she chose for it.
 *
 * @example startEntryIn(newEntryDraft(), "store-natal").storeId // "store-natal"
 */
export function startEntryIn(
  draft: EntryDraft,
  currentStoreId: string | null
): EntryDraft {
  if (currentStoreId === null || draft.items.length > 0 || draft.uncertain)
    return draft
  return { ...draft, storeId: currentStoreId }
}

/**
 * The saved draft, or a new one (with a new key) when there's none or it
 * doesn't parse.
 *
 * @example const draft = loadEntryDraft(deviceStorage(), user.user_id)
 */
export function loadEntryDraft(
  storage: KeyValueStorage,
  userId: string,
  newKey: () => string = randomUuid
): EntryDraft {
  return (
    readSaved(storage, entryDraftKey(userId), entryDraftSchema) ??
    newEntryDraft(newKey)
  )
}

export function saveEntryDraft(
  storage: KeyValueStorage,
  userId: string,
  draft: EntryDraft
): void {
  writeSaved(storage, entryDraftKey(userId), draft)
}

/** After the API recorded the entry: the next draft starts clean, with a new key. */
export function clearEntryDraft(
  storage: KeyValueStorage,
  userId: string
): void {
  removeSaved(storage, entryDraftKey(userId))
}

/**
 * Adds one unit of `variant`: a variant already on the list gets +1 on its
 * last line (scanning each item of a box counts the box); a new one gets a
 * line with quantity 1 and `cost` prefilled.
 *
 * @example addVariant(draft, kaiak, { id: "l2", cost: "39,90" })
 */
export function addVariant(
  draft: EntryDraft,
  variant: VariantRef,
  line: { id: string; cost?: string }
): EntryDraft {
  const last = draft.items.findLast((item) => item.variant.id === variant.id)
  if (last)
    return updateItem(draft, last.id, {
      quantity: Math.min(last.quantity + 1, MAX_ITEM_QUANTITY),
    })
  if (draft.items.length >= MAX_ENTRY_ITEMS) return draft
  const item: DraftItem = {
    id: line.id,
    variant,
    lotCode: "",
    expiresOn: "",
    quantity: 1,
    cost: line.cost ?? "",
  }
  return { ...draft, items: [...draft.items, item] }
}

/**
 * "Outro lote": a new line for the same variant right below `id` (same
 * cost, quantity 1, no lot yet).
 */
export function addLotLine(
  draft: EntryDraft,
  id: string,
  newId: string
): EntryDraft {
  const index = draft.items.findIndex((item) => item.id === id)
  const source = draft.items[index]
  if (!source || draft.items.length >= MAX_ENTRY_ITEMS) return draft
  const line: DraftItem = {
    ...source,
    id: newId,
    lotCode: "",
    expiresOn: "",
    quantity: 1,
  }
  return { ...draft, items: draft.items.toSpliced(index + 1, 0, line) }
}

export function updateItem(
  draft: EntryDraft,
  id: string,
  changes: Partial<Omit<DraftItem, "id" | "variant">>
): EntryDraft {
  return {
    ...draft,
    items: draft.items.map((item) =>
      item.id === id ? { ...item, ...changes } : item
    ),
  }
}

export function removeItem(draft: EntryDraft, id: string): EntryDraft {
  return { ...draft, items: draft.items.filter((item) => item.id !== id) }
}

/** Units in a draft (or a recorded entry), all lines together. */
export function draftUnitCount(draft: {
  items: ReadonlyArray<{ quantity: number }>
}): number {
  return draft.items.reduce((sum, item) => sum + item.quantity, 0)
}

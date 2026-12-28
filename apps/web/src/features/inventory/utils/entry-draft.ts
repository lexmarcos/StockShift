import { z } from "zod"

import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { EntryKind, VariantRef } from "@/types/api"
import { formatMonthYear } from "@/utils/expiry-month"
import { randomUuid } from "@/utils/random-uuid"

import { entryKindSchema, variantRefSchema } from "../api/schemas"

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
  /**
   * Month/year as typed ("03/28"), or "" for no expiry; sent as the
   * month's last day (`utils/expiry-month.ts`).
   */
  expiry: string
  quantity: number
  /** As typed ("39,90"); turned into cents on submit. */
  cost: string
}

/**
 * A barcode the scanner read that didn't become a line: no product has it
 * (`lookupFailed: false`), or the lookup got no answer (`true`, so she can
 * search it again). `reads` = how many times it was read: the quantity the
 * line gets once the product is registered (or found).
 */
export type MissedCode = { code: string; reads: number; lookupFailed: boolean }

export type EntryDraft = {
  idempotencyKey: string
  storeId: string | null
  /**
   * "Estoque que eu já tinha" = `opening`; otherwise an order (`purchase`),
   * also in drafts saved before the question.
   */
  kind: EntryKind
  items: DraftItem[]
  /** Codes read that aren't lines (yet); absent in drafts saved before them. */
  missedCodes: MissedCode[]
  /**
   * It was sent and no answer settled it yet: set before the request goes
   * out (`utils/entry-sending.ts`), kept while the entry may exist (no
   * answer, 5xx). The draft stays locked to "Tentar de novo" with the same
   * key, so an edit can't be mistaken for what was recorded.
   */
  uncertain: boolean
  /** The key had already recorded another entry; shown until she says she saw it. */
  earlier?: EarlierEntry | undefined
}

/** One line of what an earlier entry recorded. */
export type RecordedLine = {
  variantId: string
  lotCode: string | null
  expiresOn: string | null
  quantity: number
}

export type EarlierEntry = {
  entryId: string
  /** How many units it recorded; null when it couldn't be read. */
  units: number | null
  /** What it recorded, until she says what that means here (then empty). */
  lines: RecordedLine[]
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * Drafts saved before month/year kept a full date in `expiresOn`
 * ("2028-03-15"): it reads as its month ("03/28"), sent as the last day.
 */
function expiryFromOlderDraft(saved: unknown): unknown {
  if (typeof saved !== "object" || saved === null || "expiry" in saved)
    return saved
  const expiresOn = "expiresOn" in saved ? saved.expiresOn : undefined
  const iso = typeof expiresOn === "string" ? expiresOn : ""
  return { ...saved, expiry: ISO_DAY.test(iso) ? formatMonthYear(iso) : iso }
}

const draftItemSchema: z.ZodType<DraftItem> = z.preprocess(
  expiryFromOlderDraft,
  z.object({
    id: z.string(),
    variant: variantRefSchema,
    lotCode: z.string(),
    expiry: z.string(),
    quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
    cost: z.string(),
  })
)

/** Distinct codes kept as missed: a box has far fewer kinds of product. */
export const MAX_MISSED_CODES = 100

const missedCodeSchema: z.ZodType<MissedCode> = z.object({
  code: z.string().min(1),
  reads: z.number().int().min(1),
  lookupFailed: z.boolean(),
})

const entryDraftSchema: z.ZodType<EntryDraft> = z.object({
  idempotencyKey: z.string().min(1),
  storeId: z.string().nullable(),
  kind: entryKindSchema.default("purchase"),
  items: z.array(draftItemSchema).max(MAX_ENTRY_ITEMS),
  missedCodes: z.array(missedCodeSchema).max(MAX_MISSED_CODES).default([]),
  uncertain: z.boolean(),
  // Absent in drafts saved before 2026-12-27.
  earlier: z
    .object({
      entryId: z.string(),
      units: z.number().int().nullable(),
      lines: z.array(
        z.object({
          variantId: z.string(),
          lotCode: z.string().nullable(),
          expiresOn: z.string().nullable(),
          quantity: z.number().int(),
        })
      ),
    })
    .optional(),
})

/** One draft per person on a device (a shared phone keeps them apart). */
export function entryDraftKey(userId: string): string {
  return `stockshift:entry-draft:${userId}`
}

/** @example newEntryDraft() // { idempotencyKey: "3b24…", storeId: null, kind: "purchase", items: [], missedCodes: [], uncertain: false } */
export function newEntryDraft(newKey: () => string = randomUuid): EntryDraft {
  return {
    idempotencyKey: newKey(),
    storeId: null,
    kind: "purchase",
    items: [],
    missedCodes: [],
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

/** The saved draft, or null when there's none or it doesn't parse. */
export function savedEntryDraft(
  storage: KeyValueStorage,
  userId: string
): EntryDraft | null {
  return readSaved(storage, entryDraftKey(userId), entryDraftSchema)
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
  return savedEntryDraft(storage, userId) ?? newEntryDraft(newKey)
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
 * `edit` on a draft that may be on its way: what was sent stays as it was
 * sent (only the same request may go again), whatever comes late to change
 * it. The codes without a product aren't part of the request.
 *
 * @example editEntry(draft, (d) => addVariant(d, kaiak, line))
 */
export function editEntry(
  draft: EntryDraft,
  edit: (draft: EntryDraft) => EntryDraft
): EntryDraft {
  const next = edit(draft)
  if (!draft.uncertain) return next
  return { ...draft, missedCodes: next.missedCodes }
}

/**
 * Whether `variant` can't get a line: it has none and the entry already has
 * the API's 100 (the screen says so; nothing is dropped in silence).
 *
 * @example entryIsFullFor(draft, kaiak) // true with 100 lines and no Kaiak among them
 */
export function entryIsFullFor(draft: EntryDraft, variantId: string): boolean {
  return (
    draft.items.length >= MAX_ENTRY_ITEMS &&
    !draft.items.some((item) => item.variant.id === variantId)
  )
}

/**
 * Adds `units` of `variant`: a variant already on the list counts them on
 * its last line (up to 500); a new one gets a line with `cost` prefilled.
 * Unchanged when the entry is full (`entryIsFullFor`).
 *
 * @example addUnits(draft, kaiak, 3, { id: "l2", cost: "39,90" })
 */
export function addUnits(
  draft: EntryDraft,
  variant: VariantRef,
  units: number,
  line: { id: string; cost?: string }
): EntryDraft {
  const last = draft.items.findLast((item) => item.variant.id === variant.id)
  if (last)
    return updateItem(draft, last.id, {
      quantity: Math.min(last.quantity + units, MAX_ITEM_QUANTITY),
    })
  if (draft.items.length >= MAX_ENTRY_ITEMS) return draft
  const item: DraftItem = {
    id: line.id,
    variant,
    lotCode: "",
    expiry: "",
    quantity: Math.min(units, MAX_ITEM_QUANTITY),
    cost: line.cost ?? "",
  }
  return { ...draft, items: [...draft.items, item] }
}

/**
 * Adds one unit of `variant` (scanning each item of a box counts the box).
 *
 * @example addVariant(draft, kaiak, { id: "l2", cost: "39,90" })
 */
export function addVariant(
  draft: EntryDraft,
  variant: VariantRef,
  line: { id: string; cost?: string }
): EntryDraft {
  return addUnits(draft, variant, 1, line)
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
    expiry: "",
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

/**
 * Units of one variant across its lines.
 *
 * @example variantUnits(draft, "v-kaiak-25") // 3
 */
export function variantUnits(draft: EntryDraft, variantId: string): number {
  return draftUnitCount({
    items: draft.items.filter((item) => item.variant.id === variantId),
  })
}

/** Units in a draft (or a recorded entry), all lines together. */
export function draftUnitCount(draft: {
  items: ReadonlyArray<{ quantity: number }>
}): number {
  return draft.items.reduce((sum, item) => sum + item.quantity, 0)
}

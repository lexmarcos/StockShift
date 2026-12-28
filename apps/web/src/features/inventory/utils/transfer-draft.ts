import { z } from "zod"

import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import { randomUuid } from "@/utils/random-uuid"

// The transfer being prepared ("Nova transferência"), kept on the device
// after every change like the entry draft: a reload or a call never loses
// the labels read. The idempotency key is born with the draft and lives as
// long as it does, so every send of this draft (retries after a lost answer
// included) is one transfer.

/** The API's `MAX_UNIT_CODES` per transfer. */
export const MAX_TRANSFER_UNITS = 200

export type TransferDraft = {
  idempotencyKey: string
  fromStoreId: string | null
  toStoreId: string | null
  /** Unit codes read, in order, once each. */
  codes: string[]
  /**
   * It was sent and no answer settled it yet: set before the request goes
   * out (`utils/transfer-sending.ts`), kept while the transfer may exist
   * (no answer, 5xx). The draft stays locked to "Tentar de novo" with the
   * same key.
   */
  uncertain: boolean
  /** The key had already made another transfer; shown until she says she saw it. */
  earlier?: EarlierTransfer | undefined
}

export type EarlierTransfer = {
  transferId: string
  /** How many units it took; null when it couldn't be read. */
  units: number | null
  /** How many units of this draft went in it (they left the list). */
  taken: number
}

const transferDraftSchema: z.ZodType<TransferDraft> = z.object({
  idempotencyKey: z.string().min(1),
  fromStoreId: z.string().nullable(),
  toStoreId: z.string().nullable(),
  codes: z.array(z.string()).max(MAX_TRANSFER_UNITS),
  uncertain: z.boolean(),
  // Absent in drafts saved before 2026-12-27.
  earlier: z
    .object({
      transferId: z.string(),
      units: z.number().int().nullable(),
      taken: z.number().int(),
    })
    .optional(),
})

/** One draft per person on a device. */
export function transferDraftKey(userId: string): string {
  return `stockshift:transfer-draft:${userId}`
}

/** @example newTransferDraft() // { idempotencyKey: "3b24…", fromStoreId: null, toStoreId: null, codes: [], uncertain: false } */
export function newTransferDraft(
  newKey: () => string = randomUuid
): TransferDraft {
  return {
    idempotencyKey: newKey(),
    fromStoreId: null,
    toStoreId: null,
    codes: [],
    uncertain: false,
  }
}

/** The saved draft, or null when there's none or it doesn't parse. */
export function savedTransferDraft(
  storage: KeyValueStorage,
  userId: string
): TransferDraft | null {
  return readSaved(storage, transferDraftKey(userId), transferDraftSchema)
}

/** The saved draft, or a new one when there's none or it doesn't parse. */
export function loadTransferDraft(
  storage: KeyValueStorage,
  userId: string,
  newKey: () => string = randomUuid
): TransferDraft {
  return savedTransferDraft(storage, userId) ?? newTransferDraft(newKey)
}

export function saveTransferDraft(
  storage: KeyValueStorage,
  userId: string,
  draft: TransferDraft
): void {
  writeSaved(storage, transferDraftKey(userId), draft)
}

export function clearTransferDraft(
  storage: KeyValueStorage,
  userId: string
): void {
  removeSaved(storage, transferDraftKey(userId))
}

/**
 * Adds a code read: a repeat counts once; past 200 nothing is added.
 *
 * @example addTransferCode(draft, "7K3QX9M")
 */
export function addTransferCode(
  draft: TransferDraft,
  code: string
): TransferDraft {
  if (draft.codes.includes(code)) return draft
  if (draft.codes.length >= MAX_TRANSFER_UNITS) return draft
  return { ...draft, codes: [...draft.codes, code] }
}

export function removeTransferCode(
  draft: TransferDraft,
  code: string
): TransferDraft {
  return { ...draft, codes: draft.codes.filter((c) => c !== code) }
}

/**
 * Another origin: the destination can't be the same store, and the labels
 * read belong to the old origin's shelf, so they stay (each row says
 * whether its unit is there).
 *
 * @example chooseOrigin(draft, "store-natal")
 */
export function chooseOrigin(
  draft: TransferDraft,
  fromStoreId: string
): TransferDraft {
  const toStoreId = draft.toStoreId === fromStoreId ? null : draft.toStoreId
  return { ...draft, fromStoreId, toStoreId }
}

/**
 * Where a transfer opened on the screen starts: one with nothing read yet
 * leaves from the current store; one with units (or awaiting "Tentar de
 * novo") keeps its origin, since its units are there.
 *
 * @example startTransferFrom(newTransferDraft(), "store-natal").fromStoreId // "store-natal"
 */
export function startTransferFrom(
  draft: TransferDraft,
  currentStoreId: string | null
): TransferDraft {
  if (currentStoreId === null || draft.codes.length > 0 || draft.uncertain)
    return draft
  return chooseOrigin(draft, currentStoreId)
}

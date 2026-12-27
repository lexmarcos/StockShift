import { z } from "zod"

import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { CustomerRef, Lot, UnitForSale, VariantRef } from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import { lotSchema } from "../api/schemas"
import type { RowCharge } from "./charge-state"
import { isOfferedMethod, MAX_PAYMENT_ROWS } from "./payment-methods"
import {
  rowCharge,
  UNCHOSEN_ROW,
  type DiscountInput,
  type PaymentRow,
} from "./sale-money"

// The sale being made ("Nova venda"), kept on the device after every change
// like the entry and transfer drafts: a call, a reload or a closed tab never
// loses a half-scanned sale. The idempotency key is born with the draft and
// lives as long as it does, so every send of this draft (retries after a
// lost answer included) makes one sale. Costs are never kept here.

/** The API's `MAX_UNIT_CODES` per sale. */
export const MAX_SALE_UNITS = 200

/** One scanned unit, as the lookup answered it (the server prices the sale again). */
export type SaleDraftLine = {
  code: string
  variant: VariantRef
  lot: Lot
  priceCents: number
  photoUrl: string | null
}

export type SaleDraft = {
  idempotencyKey: string
  /** The store selling; the current store until a unit is read. */
  storeId: string | null
  /** Units read, in order, once each. */
  lines: SaleDraftLine[]
  discount: DiscountInput
  /**
   * One row covers the total; more split it ("Dividir pagamento"). Each has
   * no method until she picks it.
   */
  payments: PaymentRow[]
  customer: CustomerRef | null
  /**
   * The day it was made (`YYYY-MM-DD`), picked for a sale typed in later;
   * absent = today, whenever it is sent. A send with no answer pins its day.
   */
  soldOn?: string | undefined
  /**
   * It was sent and no answer settled it yet: set before the request goes
   * out (`utils/sale-sending.ts`), kept while the sale may exist (no answer,
   * 5xx). The draft stays locked to "Tentar de novo" with the same key.
   */
  uncertain: boolean
  /**
   * What `uncertain` is about when it isn't a sale: the units were asked to
   * be charged by a payment link, which may already hold them. Only that
   * same request may go out until an answer settles it
   * (`utils/payment-link-draft.ts`).
   */
  sent?: "link"
  /**
   * The key had already made another sale, found when these items were
   * sent: shown until she dismisses it or finishes. `itemsTaken`: how many
   * of the items here that sale had sold.
   */
  earlier?: EarlierSale | undefined
}

export type EarlierSale = {
  saleId: string
  /** Null when the sale couldn't be read. */
  totalCents: number | null
  itemsTaken: number
}

const variantSchema: z.ZodType<VariantRef> = z.object({
  id: z.string(),
  label: z.string().nullable(),
  product: z.object({
    id: z.string(),
    name: z.string(),
    brand: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
})

const methodSchema = z.string().refine(isOfferedMethod)

const rowChargeSchema: z.ZodType<RowCharge> = z.object({
  key: z.string().min(1),
  amountCents: z.number().int(),
  installments: z.number().int(),
  id: z.string().nullable(),
  orderRef: z.string().nullable(),
  opened: z.boolean(),
  status: z.enum(["open", "approved", "declined", "refunded", "used"]),
  saleId: z.string().nullable(),
})

// A draft saved before fiado had only money-now rows, and one saved before
// InfinitePay no `charge`, before other card machines no
// `cardInstallments`, before the main button charged no `otherMachine`: they still parse.
// `z.enum`, not `z.literal`: zod lives in the login's entry chunk, and
// `z.literal` alone would add its class there (~0.4 kB gzip; the login
// budget has none to spare).
const paymentRowSchema: z.ZodType<PaymentRow> = z.union([
  z.object({
    // Not `z.null()`, for the same reason.
    method: z
      .string()
      .nullable()
      .refine((method): method is null => method === null),
    amount: z.string(),
  }),
  z.object({
    method: methodSchema,
    amount: z.string(),
    charge: rowChargeSchema.optional(),
    cardInstallments: z.number().int().optional(),
    otherMachine: z.boolean().optional(),
  }),
  z.object({
    method: z.enum(["fiado"]),
    amount: z.string(),
    installments: z.object({
      count: z.number().int(),
      firstDueOn: z.string(),
    }),
  }),
])

/**
 * The draft as kept on the device. `asksMethod`: saved by an app that asks
 * how the sale is paid; absent before 2026-12-27, when it started on Pix.
 */
type SavedDraft = SaleDraft & { asksMethod?: boolean | undefined }

const savedDraftSchema: z.ZodType<SavedDraft> = z.object({
  idempotencyKey: z.string().min(1),
  storeId: z.string().nullable(),
  lines: z
    .array(
      z.object({
        code: z.string(),
        variant: variantSchema,
        lot: lotSchema,
        priceCents: z.number().int().nonnegative(),
        photoUrl: z.string().nullable(),
      })
    )
    .max(MAX_SALE_UNITS),
  discount: z.object({
    kind: z.enum(["cents", "percent"]),
    text: z.string(),
  }),
  payments: z.array(paymentRowSchema).min(1).max(MAX_PAYMENT_ROWS),
  customer: z.object({ id: z.string(), name: z.string() }).nullable(),
  // Absent for today, and in drafts saved before late sales.
  soldOn: z.string().optional(),
  uncertain: z.boolean(),
  // Absent in drafts saved before payment links.
  sent: z.enum(["link"]).optional(),
  // Absent in drafts saved before 2026-12-27.
  earlier: z
    .object({
      saleId: z.string(),
      totalCents: z.number().int().nullable(),
      itemsTaken: z.number().int(),
    })
    .optional(),
  asksMethod: z.boolean().optional(),
})

/** One draft per person on a device. */
export function saleDraftKey(userId: string): string {
  return `stockshift:sale-draft:${userId}`
}

/** @example newSaleDraft().payments // [{ method: null, amount: "" }] */
export function newSaleDraft(newKey: () => string = randomUuid): SaleDraft {
  return {
    idempotencyKey: newKey(),
    storeId: null,
    lines: [],
    discount: { kind: "cents", text: "" },
    payments: [UNCHOSEN_ROW],
    customer: null,
    uncertain: false,
  }
}

/**
 * What a draft saved before the app asked for the method means. Its only
 * row on Pix is how every sale started, and nothing in it tells her choice
 * from that start: it is asked. Asking again costs a tap; a wrong method
 * can only be undone by cancelling the sale. What she did on purpose stays:
 * another method, a split (she typed each amount under its method), and a
 * sale already sent, whose retry must be the same request.
 */
function askedMethod({ asksMethod, ...draft }: SavedDraft): SaleDraft {
  const [only] = draft.payments
  const started =
    draft.payments.length === 1 &&
    only?.method === "pix" &&
    rowCharge(only) === null
  const sent = draft.uncertain && draft.sent === undefined
  if (asksMethod || !started || sent) return draft
  return { ...draft, payments: [UNCHOSEN_ROW] }
}

/** The saved draft, or null when there's none or it doesn't parse. */
export function savedSaleDraft(
  storage: KeyValueStorage,
  userId: string
): SaleDraft | null {
  const saved = readSaved(storage, saleDraftKey(userId), savedDraftSchema)
  return saved && askedMethod(saved)
}

/** The saved draft, or a new one when there's none or it doesn't parse. */
export function loadSaleDraft(
  storage: KeyValueStorage,
  userId: string,
  newKey: () => string = randomUuid
): SaleDraft {
  return savedSaleDraft(storage, userId) ?? newSaleDraft(newKey)
}

export function saveSaleDraft(
  storage: KeyValueStorage,
  userId: string,
  draft: SaleDraft
): void {
  const saved: SavedDraft = { ...draft, asksMethod: true }
  writeSaved(storage, saleDraftKey(userId), saved)
}

export function clearSaleDraft(storage: KeyValueStorage, userId: string): void {
  removeSaved(storage, saleDraftKey(userId))
}

/**
 * The line for a unit the lookup said can be sold.
 *
 * @example saleLine(unit) // { code: "7K3QX9M", priceCents: 6990, … }
 */
export function saleLine(unit: UnitForSale): SaleDraftLine {
  return {
    code: unit.code,
    variant: unit.variant,
    lot: unit.lot,
    priceCents: unit.price_cents,
    photoUrl: unit.photo_url ?? null,
  }
}

/** Adds a line: a code already in the sale counts once; past 200 nothing is added. */
export function addSaleLine(draft: SaleDraft, line: SaleDraftLine): SaleDraft {
  if (draft.lines.some((l) => l.code === line.code)) return draft
  if (draft.lines.length >= MAX_SALE_UNITS) return draft
  return { ...draft, lines: [...draft.lines, line] }
}

export function removeSaleLine(draft: SaleDraft, code: string): SaleDraft {
  return { ...draft, lines: draft.lines.filter((l) => l.code !== code) }
}

/** The sum of the scanned prices. */
export function saleSubtotal(draft: SaleDraft): number {
  return draft.lines.reduce((sum, line) => sum + line.priceCents, 0)
}

/**
 * Where a sale opened on the screen happens: one with nothing read yet in
 * the current store; one with units (or awaiting "Tentar de novo") keeps
 * its store, since its units are there; so does one with a card charge,
 * which only pays a sale of the store it was made in.
 *
 * @example startSaleIn(newSaleDraft(), "store-natal").storeId // "store-natal"
 */
export function startSaleIn(
  draft: SaleDraft,
  currentStoreId: string | null
): SaleDraft {
  const settled =
    draft.lines.length > 0 ||
    draft.uncertain ||
    draft.payments.some((row) => rowCharge(row) !== null)
  if (currentStoreId === null || settled) return draft
  return { ...draft, storeId: currentStoreId }
}

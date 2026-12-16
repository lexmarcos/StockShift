import { z } from "zod"

import { discountBody } from "@/testing/fake-sales-rules"
import type {
  PaymentLinkStatusView,
  UrlProblem,
  UserRef,
  VariantRef,
} from "@/types/api"

// What FakeSalesApi's payment links keep and allow, apart from the app's own
// code (apps/api sales `domain/payment_link.rs`, migrations 0026–0027).

/** `POST /payment-links`: never a price. */
export const createLinkBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  unit_codes: z.array(z.string()),
  customer_id: z.string().nullable().optional(),
  discount: discountBody,
  note: z.string().nullable().optional(),
})
/** `POST /payment-links/{id}/confirm`. */
export const confirmLinkBody = z.strictObject({ method: z.string() })

const HOUR_MS = 3_600_000
export const LINK_LIFETIME_MS = 24 * HOUR_MS
/** Units stay reserved this long past the deadline. */
export const HOLD_MARGIN_MS = 600_000
export const MIN_LINK_CENTS = 100

export type StoredLink = {
  id: string
  key: string
  storeId: string
  status: PaymentLinkStatusView
  url: string | null
  description: string
  createdAt: number
  createdBy: UserRef
  customerId: string | null
  note: string | null
  lines: { code: string; priceCents: number }[]
  subtotal: number
  discount: number
  method: "pix" | "credit_card" | null
  unsold: {
    reason: "given_up" | "unit_unavailable" | "customer_archived" | "refused"
    detail: string
  } | null
  decidedAt: number | null
  decidedBy: UserRef | null
  saleId: string | null
  refundedAt: number | null
}

/** A link someone made before the test starts. */
export type PaymentLinkFixture = {
  id?: string
  store: string
  codes: readonly string[]
  customerId?: string
  discountCents?: number
  note?: string
  /** Hours until its deadline (24 = just made, negative = expired). */
  hoursLeft?: number
  /** `null`: InfinitePay gave no address. */
  url?: string | null
  status?: PaymentLinkStatusView
  method?: "pix" | "credit_card"
  unsold?: StoredLink["unsold"]
}

export function deadlineOf(link: StoredLink): number {
  return link.createdAt + LINK_LIFETIME_MS
}

export function totalOf(link: StoredLink): number {
  return link.subtotal - link.discount
}

/** `PaymentLinkStatus::change`: why `from` can't become `to`, or null. */
export function changeRefusal(
  from: PaymentLinkStatusView,
  to: PaymentLinkStatusView
): string | null {
  const allowed: Record<PaymentLinkStatusView, PaymentLinkStatusView[]> = {
    waiting: ["sold", "cancelled", "paid"],
    cancelled: ["paid", "sold"],
    paid: ["sold", "refunded"],
    sold: [],
    refunded: [],
  }
  if (from === to || allowed[from].includes(to)) return null
  if (from === "sold") return "it already made a sale"
  if (from === "refunded") return "it was already refunded"
  if (from === "paid") return "it was already confirmed as paid"
  return "it was never confirmed as paid"
}

/** `no_address_because`: why InfinitePay isn't asked for an address. */
export function noAddressBecause(link: StoredLink, now: number): string | null {
  if (link.status === "cancelled") return "it was given up"
  if (link.status !== "waiting") return "it was already paid"
  if (link.url !== null) return "it already has one"
  return now >= deadlineOf(link) ? "it expired" : null
}

/** `inventory_utc_text`: to the second, in UTC. */
export function utcText(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
}

/** What InfinitePay does when asked for an address. */
export type FakeInfinitePay = "answers" | UrlProblem

/** `link_description`: "Kaiak 25 ml e mais 1". */
export function descriptionOf(first: VariantRef, units: number): string {
  const name = [first.product.name, first.label].filter(Boolean).join(" ")
  return units > 1 ? `${name} e mais ${units - 1}` : name
}

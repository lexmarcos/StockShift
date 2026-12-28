import { z } from "zod"

import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import type { CustomerPaymentRequest, ReceivedPayment } from "@/types/api"
import { companyToday } from "@/utils/expiry"

import { paymentMethodSchema } from "../api/schemas"

// A customer's payment that was sent and has no answer yet, kept on the
// device from before the request goes out until its answer: left mid-send
// and typed again, the money would be recorded twice. One per person and
// customer; while it waits, only it can be sent ("Tentar de novo").

/** The whole request, with the day it was sent on (see `waitingPayment`). */
export type WaitingPayment = CustomerPaymentRequest & {
  customerId: string
  received_on: string
}

const waitingPaymentSchema: z.ZodType<WaitingPayment> = z.object({
  customerId: z.string().min(1),
  store_id: z.string().min(1),
  idempotency_key: z.string().min(1),
  method: paymentMethodSchema,
  amount_cents: z.number().int(),
  card_installments: z.number().int().optional(),
  note: z.string().nullable(),
  received_on: z.string(),
})

/** @example waitingPaymentKey("u-1", "c-1") // "stockshift:payment-waiting:u-1:c-1" */
export function waitingPaymentKey(userId: string, customerId: string): string {
  return `stockshift:payment-waiting:${userId}:${customerId}`
}

export function savedWaitingPayment(
  storage: KeyValueStorage,
  userId: string,
  customerId: string
): WaitingPayment | null {
  const key = waitingPaymentKey(userId, customerId)
  return readSaved(storage, key, waitingPaymentSchema)
}

export function saveWaitingPayment(
  storage: KeyValueStorage,
  userId: string,
  payment: WaitingPayment
): void {
  writeSaved(storage, waitingPaymentKey(userId, payment.customerId), payment)
}

export function forgetWaitingPayment(
  storage: KeyValueStorage,
  userId: string,
  customerId: string
): void {
  removeSaved(storage, waitingPaymentKey(userId, customerId))
}

/** A payment as it is first sent: without a day, it is the API's today. */
export type PaymentRequest = CustomerPaymentRequest & { customerId: string }

/**
 * What a retry of `request` says: the same, naming the day it was sent on.
 * Sent again tomorrow, today's payment is still today's.
 *
 * @example waitingPayment(request, "2026-12-27").received_on // "2026-12-27"
 */
export function waitingPayment(
  request: PaymentRequest,
  today: string = companyToday()
): WaitingPayment {
  return { ...request, received_on: request.received_on ?? today }
}

/**
 * Whether `payment` is what `request` asked for, but for the day: a retry
 * names the one its first send left to the API's clock, which may have been
 * another at midnight.
 *
 * @example paymentMadeBy(request, account.payments[0])
 */
export function paymentMadeBy(
  request: PaymentRequest,
  payment: ReceivedPayment
): boolean {
  return (
    request.customerId === payment.customer_id &&
    request.store_id === payment.store.id &&
    request.method === payment.method &&
    request.amount_cents === payment.amount_cents &&
    (request.card_installments ?? null) === payment.card_installments &&
    (request.note ?? null) === payment.note
  )
}

/** Router state that opens the receipt of `paymentId` on the customer's page. */
export function openReceiptState(paymentId: string) {
  return { receiptOf: paymentId }
}

/** @example receiptAsked(location.state) // "payment-1", or null */
export function receiptAsked(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null
  if (!("receiptOf" in state)) return null
  return typeof state.receiptOf === "string" ? state.receiptOf : null
}

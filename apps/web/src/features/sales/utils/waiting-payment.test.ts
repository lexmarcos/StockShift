import { describe, expect, it } from "vitest"

import { MemoryStorage } from "@/testing/memory-storage"
import type { ReceivedPayment } from "@/types/api"

import {
  forgetWaitingPayment,
  paymentMadeBy,
  receiptAsked,
  savedWaitingPayment,
  saveWaitingPayment,
  waitingPayment,
  waitingPaymentKey,
  type PaymentRequest,
} from "./waiting-payment"

const request: PaymentRequest = {
  customerId: "c-1",
  store_id: "s-1",
  idempotency_key: "k-1",
  method: "credit_card",
  amount_cents: 5000,
  card_installments: 2,
  note: "na porta",
}

const made: ReceivedPayment = {
  id: "p-1",
  customer_id: "c-1",
  store: { id: "s-1", name: "Natal" },
  method: "credit_card",
  amount_cents: 5000,
  card_installments: 2,
  note: "na porta",
  received_at: "2026-12-28T03:00:00Z",
  received_on: "2026-12-28",
  received_by: { id: "u-1", display_name: "Ana" },
  allocations: [],
  old_debt_allocations: [],
}

describe("a payment waiting for its answer", () => {
  it("keeps the whole request, with the day it was sent on, per person and customer", () => {
    const storage = new MemoryStorage()
    const waiting = waitingPayment(request, "2026-12-27")
    expect(waiting).toEqual({ ...request, received_on: "2026-12-27" })
    saveWaitingPayment(storage, "u-1", waiting)
    expect(savedWaitingPayment(storage, "u-1", "c-1")).toEqual(waiting)
    expect(savedWaitingPayment(storage, "u-2", "c-1")).toBeNull()
    expect(savedWaitingPayment(storage, "u-1", "c-2")).toBeNull()
    forgetWaitingPayment(storage, "u-1", "c-1")
    expect(savedWaitingPayment(storage, "u-1", "c-1")).toBeNull()
  })

  it("keeps the day she picked, and counts a damaged one as none", () => {
    const late = { ...request, received_on: "2026-12-20" }
    expect(waitingPayment(late, "2026-12-27").received_on).toBe("2026-12-20")
    const storage = new MemoryStorage()
    storage.setItem(waitingPaymentKey("u-1", "c-1"), "{}")
    expect(savedWaitingPayment(storage, "u-1", "c-1")).toBeNull()
  })

  it("is the recorded one whatever its day, and another when any fact differs", () => {
    expect(paymentMadeBy(request, made)).toBe(true)
    const others: ReceivedPayment[] = [
      { ...made, customer_id: "c-2" },
      { ...made, store: { id: "s-2", name: "Janduís" } },
      { ...made, method: "pix" },
      { ...made, amount_cents: 5001 },
      { ...made, card_installments: 3 },
      { ...made, note: null },
    ]
    for (const other of others)
      expect(paymentMadeBy(request, other)).toBe(false)
  })

  it("reads which receipt was asked for from any router state", () => {
    expect(receiptAsked({ receiptOf: "p-1" })).toBe("p-1")
    for (const state of [null, undefined, "x", {}, { receiptOf: 1 }])
      expect(receiptAsked(state)).toBeNull()
  })
})

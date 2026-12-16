import { z } from "zod"

import type {
  LinkPayment,
  PaymentLink,
  PaymentLinkAvailability,
  PaymentLinkLine,
  PaymentLinkPage,
  PaymentLinkStatusView,
  PaymentLinkSummary,
  Unsold,
  UrlProblem,
} from "@/types/api"

import { infinitePayAddress } from "../utils/payment-link-address"
import {
  customerRefSchema,
  paymentMethodSchema,
  storeRefSchema,
  userRefSchema,
  variantRefSchema,
} from "./schemas"

// Payment links as the API sends them (see `schemas.ts` for the rules).

/**
 * The address customers get: anything but https on InfinitePay's own
 * domains reads as no address, so it can never be shown, copied or sent.
 * Not a parse error: that would count as "no answer" and lock the sale on
 * the same request forever.
 */
const addressSchema = z.string().nullable().transform(infinitePayAddress)

const linkStatusSchema: z.ZodType<PaymentLinkStatusView> = z.enum([
  "waiting",
  "sold",
  "cancelled",
  "paid",
  "refunded",
])

const unsoldSchema: z.ZodType<Unsold> = z.object({
  reason: z.enum([
    "given_up",
    "unit_unavailable",
    "customer_archived",
    "refused",
  ]),
  detail: z.string(),
})

const urlProblemSchema: z.ZodType<UrlProblem> = z.enum([
  "refused",
  "unavailable",
])

const linkPaymentSchema: z.ZodType<LinkPayment> = z.object({
  method: paymentMethodSchema,
  confirmed_by: z.enum(["seller", "infinitepay"]),
  paid_cents: z.number().int().nullable(),
  installments: z.number().int().nullable(),
  receipt_url: z.string().nullable(),
})

const linkLineSchema: z.ZodType<PaymentLinkLine> = z.object({
  code: z.string(),
  variant: variantRefSchema,
  unit_price_cents: z.number().int(),
})

export const paymentLinkSchema: z.ZodType<PaymentLink> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: linkStatusSchema,
  expired: z.boolean(),
  url: addressSchema,
  url_problem: urlProblemSchema.nullable(),
  description: z.string(),
  created_at: z.string(),
  created_by: userRefSchema,
  expires_at: z.string(),
  reserved_until: z.string().nullable(),
  customer: customerRefSchema.nullable(),
  note: z.string().nullable(),
  lines: z.array(linkLineSchema),
  subtotal_cents: z.number().int(),
  discount_cents: z.number().int(),
  total_cents: z.number().int(),
  decided_at: z.string().nullable(),
  decided_by: userRefSchema.nullable(),
  payment: linkPaymentSchema.nullable(),
  unsold: unsoldSchema.nullable(),
  sale_id: z.string().nullable(),
  refunded_at: z.string().nullable(),
})

const linkSummarySchema: z.ZodType<PaymentLinkSummary> = z.object({
  id: z.string(),
  store: storeRefSchema,
  status: linkStatusSchema,
  expired: z.boolean(),
  url: addressSchema,
  description: z.string(),
  created_at: z.string(),
  expires_at: z.string(),
  customer: customerRefSchema.nullable(),
  unit_count: z.number().int(),
  total_cents: z.number().int(),
  unsold: unsoldSchema.nullable(),
})

export const paymentLinkPageSchema: z.ZodType<PaymentLinkPage> = z.object({
  items: z.array(linkSummarySchema),
  next_cursor: z.string().nullable(),
})

export const paymentLinkAvailabilitySchema: z.ZodType<PaymentLinkAvailability> =
  z.object({ available: z.boolean(), automatic: z.boolean() })

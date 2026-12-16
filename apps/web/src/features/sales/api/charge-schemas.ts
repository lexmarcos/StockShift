import { z } from "zod"

import type {
  CardCharge,
  CardChargePage,
  CardChargeStatusView,
  ChargeCodes,
} from "@/types/api"

import { paymentMethodSchema } from "./schemas"

// Card charges as the API sends them (see `schemas.ts` for the rules).

const chargeStatusSchema: z.ZodType<CardChargeStatusView> = z.enum([
  "open",
  "approved",
  "declined",
  "refunded",
])

const chargeCodesSchema: z.ZodType<ChargeCodes> = z.object({
  nsu: z.string(),
  aut: z.string(),
  card_brand: z.string().nullable(),
  returned_at: z.string(),
})

export const cardChargeSchema: z.ZodType<CardCharge> = z.object({
  id: z.string(),
  order_ref: z.string(),
  store_id: z.string(),
  method: paymentMethodSchema,
  amount_cents: z.number().int(),
  installments: z.number().int(),
  status: chargeStatusSchema,
  codes: chargeCodesSchema.nullable(),
  created_at: z.string(),
  sale_id: z.string().nullable(),
})

export const cardChargePageSchema: z.ZodType<CardChargePage> = z.object({
  items: z.array(cardChargeSchema),
  next_cursor: z.string().nullable(),
})

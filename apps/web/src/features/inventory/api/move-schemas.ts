import { z } from "zod"

import type {
  Count,
  CountPage,
  CountProgress,
  Transfer,
  TransferPage,
  TransferUnitCounts,
  UnexpectedWhy,
  UnitLine,
} from "@/types/api"

import {
  lotSchema,
  personSchema,
  storeRefSchema,
  variantRefSchema,
} from "./schemas"

// Response schemas for transfers and stock counts (inventory phase B),
// typed against the generated DTOs like `schemas.ts`: nullable fields are
// required, the API always sends them.

const transferUnitCountsSchema: z.ZodType<TransferUnitCounts> = z.object({
  in_transit: z.number().int(),
  received: z.number().int(),
  returned: z.number().int(),
  lost: z.number().int(),
})

/** What a transfer and its summary share. */
const transferHeader = {
  id: z.string(),
  status: z.enum(["in_transit", "completed"]),
  from_store: storeRefSchema,
  to_store: storeRefSchema,
  created_at: z.string(),
  created_by: personSchema,
  note: z.string().nullable(),
  completed_at: z.string().nullable(),
  completed_by: personSchema.nullable(),
  missing: z.enum(["return", "lost"]).nullable(),
}

export const transferSchema: z.ZodType<Transfer> = z.object({
  ...transferHeader,
  units: z.array(
    z.object({
      code: z.string(),
      variant: variantRefSchema,
      lot: lotSchema,
      state: z.enum(["in_transit", "received", "returned", "lost"]),
    })
  ),
})

export const transferPageSchema: z.ZodType<TransferPage> = z.object({
  items: z.array(
    z.object({ ...transferHeader, units: transferUnitCountsSchema })
  ),
  next_cursor: z.string().nullable(),
})

const unitLineSchema: z.ZodType<UnitLine> = z.object({
  code: z.string(),
  variant: variantRefSchema,
  lot: lotSchema,
})

const unexpectedWhySchema: z.ZodType<UnexpectedWhy> = z.enum([
  "other_store",
  "in_transit",
  "sold",
  "written_off",
])

/** What a count and its summary share. */
const countHeader = {
  id: z.string(),
  store: storeRefSchema,
  status: z.enum(["open", "closed"]),
  created_at: z.string(),
  created_by: personSchema,
  closed_at: z.string().nullable(),
  closed_by: personSchema.nullable(),
  note: z.string().nullable(),
  scanned_count: z.number().int(),
}

export const countSchema: z.ZodType<Count> = z.object({
  ...countHeader,
  expected_count: z.number().int(),
  missing: z.array(unitLineSchema),
  unexpected: z.array(
    z.object({ unit: unitLineSchema, why: unexpectedWhySchema })
  ),
  closing: z
    .object({
      missing: z.enum(["write_off", "keep"]),
      bring_here: z.boolean(),
    })
    .nullable(),
})

export const countPageSchema: z.ZodType<CountPage> = z.object({
  items: z.array(z.object(countHeader)),
  next_cursor: z.string().nullable(),
})

export const countProgressSchema: z.ZodType<CountProgress> = z.object({
  scanned_count: z.number().int(),
  expected_count: z.number().int(),
  missing_count: z.number().int(),
  unexpected_count: z.number().int(),
  scanned: z.array(
    z.object({
      unit: unitLineSchema,
      expected: z.boolean(),
      why: unexpectedWhySchema.nullable(),
    })
  ),
})

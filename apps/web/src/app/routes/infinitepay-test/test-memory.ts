import { z } from "zod"

import {
  deviceStorage,
  readSaved,
  removeSaved,
  writeSaved,
} from "@/lib/device-storage"

// Temporary (see test-start.tsx): the tries and the returns, kept only in
// this browser. On an iPhone the installed app and Safari don't share them.

const ATTEMPTS_KEY = "stockshift:teste-infinitepay:tentativas"
const RETURNS_KEY = "stockshift:teste-infinitepay:retornos"
const KEPT = 60

const attemptSchema = z.object({
  orderId: z.string(),
  openedAt: z.string(),
  /** When the page was on screen again; null while InfinitePay is. */
  backAt: z.string().nullable(),
  /** What InfinitePay's screen said, marked by hand. */
  said: z.enum(["approved", "declined", "cancelled", "other"]).nullable(),
  /** Whether the return page opened, marked by hand. */
  page: z.enum(["shown", "blank", "none"]).nullable(),
})

const returnSchema = z.object({
  id: z.string(),
  at: z.string(),
  /** "iPhone · navegador" */
  where: z.string(),
  reading: z.object({
    fields: z.array(z.object({ name: z.string(), says: z.string() })),
    missing: z.array(z.string()),
    warned: z.boolean(),
    title: z.string(),
    testOrderId: z.string().nullable(),
    realCharge: z.boolean(),
  }),
})

export type Attempt = z.infer<typeof attemptSchema>
export type TestReturn = z.infer<typeof returnSchema>

/** Newest first. */
export function savedAttempts(): Attempt[] {
  return readSaved(deviceStorage(), ATTEMPTS_KEY, z.array(attemptSchema)) ?? []
}

export function saveAttempts(attempts: readonly Attempt[]): void {
  writeSaved(deviceStorage(), ATTEMPTS_KEY, attempts.slice(0, KEPT))
}

/** Newest first. */
export function savedReturns(): TestReturn[] {
  return readSaved(deviceStorage(), RETURNS_KEY, z.array(returnSchema)) ?? []
}

/** `returns` with `arrived` first, once however often it is added. */
export function withReturn(
  returns: readonly TestReturn[],
  arrived: TestReturn
): TestReturn[] {
  return [arrived, ...returns.filter(({ id }) => id !== arrived.id)].slice(
    0,
    KEPT
  )
}

export function keepReturn(arrived: TestReturn): void {
  writeSaved(deviceStorage(), RETURNS_KEY, withReturn(savedReturns(), arrived))
}

export function forgetReturns(): void {
  removeSaved(deviceStorage(), RETURNS_KEY)
}

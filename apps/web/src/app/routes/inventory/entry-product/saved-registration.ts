import { z } from "zod"

import { keptProductFormSchema } from "@/features/catalog/utils/entry-product-form"
import type { ProductFormValues } from "@/features/catalog/utils/product-form"
import { MAX_ITEM_QUANTITY } from "@/features/inventory/utils/entry-draft"
import type { RegisteredLineValues } from "@/features/inventory/utils/entry-missed-codes"
import {
  readSaved,
  removeSaved,
  writeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"
import { gtin14 } from "@/utils/gtin"

// "Produto novo" half-typed, kept on the device per user (like the entry's
// draft, so a reload or a call never loses it and leaving doesn't ask
// "Sair sem salvar?"). The photo isn't kept (too big for the storage): the
// page says so. `productId` is the product once its POST answered, so a
// reload before the line was written finishes the job instead of creating
// it again.

/** Where the registration started: the code read, or the name searched. */
export type RegistrationOrigin = { code: string | null; name: string }

export type SavedRegistration = {
  origin: RegistrationOrigin
  values: ProductFormValues
  line: RegisteredLineValues
  hadPhoto: boolean
  productId: string | null
}

const savedRegistrationSchema: z.ZodType<SavedRegistration> = z.object({
  origin: z.object({ code: z.string().nullable(), name: z.string() }),
  values: keptProductFormSchema,
  line: z.object({
    quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
    cost: z.string(),
    expiry: z.string(),
    lotCode: z.string(),
  }),
  hadPhoto: z.boolean(),
  productId: z.string().nullable(),
})

function registrationKey(userId: string): string {
  return `stockshift:entry-registration:${userId}`
}

function sameOrigin(a: RegistrationOrigin, b: RegistrationOrigin): boolean {
  if (a.code !== null && b.code !== null)
    return gtin14(a.code) === gtin14(b.code)
  return a.code === b.code && a.name === b.name
}

/**
 * The registration she left for `origin` (the same code, as GTIN-14; or,
 * without a code, the same searched name), else null.
 *
 * @example loadRegistration(deviceStorage(), user.user_id, { code: "4006381333931", name: "" })
 */
export function loadRegistration(
  storage: KeyValueStorage,
  userId: string,
  origin: RegistrationOrigin
): SavedRegistration | null {
  const saved = readSaved(
    storage,
    registrationKey(userId),
    savedRegistrationSchema
  )
  return saved && sameOrigin(saved.origin, origin) ? saved : null
}

export function saveRegistration(
  storage: KeyValueStorage,
  userId: string,
  registration: SavedRegistration
): void {
  writeSaved(storage, registrationKey(userId), registration)
}

/** Once the line is in the entry (or she used another product). */
export function clearRegistration(
  storage: KeyValueStorage,
  userId: string
): void {
  removeSaved(storage, registrationKey(userId))
}

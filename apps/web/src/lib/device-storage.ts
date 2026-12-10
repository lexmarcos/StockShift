import type { z } from "zod"

/**
 * Where the app keeps things on this device (drafts, the current store):
 * `localStorage` in the app, a Map in tests. Shared since the current store
 * (`lib/current-store.tsx`) joined inventory's drafts in it.
 */
export type KeyValueStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>

/**
 * The browser's `localStorage`, or a do-nothing stand-in where it's
 * unavailable (some private modes throw on access): the screens still
 * work, they just don't remember.
 */
export function deviceStorage(): KeyValueStorage {
  try {
    return window.localStorage
  } catch {
    return { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  }
}

/**
 * The value saved under `key`, if it still parses with `schema` (an old or
 * damaged value counts as nothing saved).
 *
 * @example readSaved(storage, "stockshift:entry-draft:u1", entryDraftSchema)
 */
export function readSaved<T>(
  storage: KeyValueStorage,
  key: string,
  schema: z.ZodType<T>
): T | null {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Saves `value` as JSON; a full or blocked storage is ignored (nothing to do about it here). */
export function writeSaved(
  storage: KeyValueStorage,
  key: string,
  value: unknown
): void {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota or private mode: the draft lives only in memory this time.
  }
}

export function removeSaved(storage: KeyValueStorage, key: string): void {
  try {
    storage.removeItem(key)
  } catch {
    // Same as writeSaved.
  }
}

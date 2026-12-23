import type { KeyValueStorage } from "@/lib/device-storage"

/**
 * The device's storage as a Map, for unit tests of what screens keep on
 * the phone (drafts, a half-typed registration).
 *
 * @example const storage = new MemoryStorage(); saveEntryDraft(storage, "u1", draft)
 */
export class MemoryStorage implements KeyValueStorage {
  readonly values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
  removeItem(key: string): void {
    this.values.delete(key)
  }
}

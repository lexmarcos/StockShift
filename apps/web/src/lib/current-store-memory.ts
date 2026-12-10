import {
  deviceStorage,
  removeSaved,
  type KeyValueStorage,
} from "@/lib/device-storage"

// Where the current store is remembered on this device, per person. Apart
// from `lib/current-store.tsx` (shell-only) because the login forgets it:
// this is the little of it that the login's JS carries.

/** The device key of `userId`'s current store. */
export function currentStoreKey(userId: string): string {
  return `stockshift:current-store:${userId}`
}

/**
 * Drops `userId`'s remembered store, so with two or more stores the
 * picker asks again. Called on every login: she says where she is each
 * time she signs in; reloads and reopening a live session keep it.
 *
 * @example forgetCurrentStore(me.user_id)
 */
export function forgetCurrentStore(
  userId: string,
  storage: KeyValueStorage = deviceStorage()
): void {
  removeSaved(storage, currentStoreKey(userId))
}

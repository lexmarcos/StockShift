import type { UnitDetail } from "@/types/api"
import { expiryText } from "@/utils/expiry"

// "Dar baixa nos vencidos" (the "Vencendo" report): router state that opens
// the write-off already on the store that has the expired units, with the
// reason chosen and the scanner open. The route reads it once and clears
// it, so a reload doesn't reopen the camera.

/** @example <Link to={paths.stock.writeOff.getHref()} state={expiredWriteOffState(store.id)}> */
export function expiredWriteOffState(storeId: string) {
  return { writeOffExpiredIn: storeId }
}

/**
 * The store whose expired units she came to write off; null for a plain visit.
 *
 * @example expiredWriteOffStore(location.state) // "store-natal"
 */
export function expiredWriteOffStore(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null
  if (!("writeOffExpiredIn" in state)) return null
  const storeId = state.writeOffExpiredIn
  return typeof storeId === "string" ? storeId : null
}

/**
 * Said on a unit about to leave as "Vencido" that isn't; null when it is.
 * Only a warning: the expiry may have been typed wrong at the entry, and
 * it can't be corrected.
 *
 * @example notExpiredWords(unit, "2026-12-25") // "Não venceu: vence em 28/07/2028"
 */
export function notExpiredWords(
  unit: Pick<UnitDetail, "expired" | "lot">,
  today: string
): string | null {
  if (unit.expired) return null
  const expiry = expiryText(unit.lot.expires_on, today)
  return `Não venceu: ${expiry ? expiry.toLowerCase() : "sem validade"}`
}

import { formatShortMoment } from "./dates"

// A unit a waiting payment link holds can't be sold, written off or sent to
// another store until the link lapses. The API says it in English with a
// UTC instant (apps/api inventory `app/unit_locks.rs` `reserved_until`,
// migration 0027), inside details of several shapes; sales and inventory
// both show it.

const RESERVED =
  /\breserved by a payment link until (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/

/**
 * Until when the refusal `detail` says the unit is reserved (an ISO
 * instant), or null when it is about something else.
 *
 * @example reservedUntil("unit 7K3QX9M can't be sold: reserved by a payment link until 2026-12-17T18:10:00Z") // "2026-12-17T18:10:00Z"
 */
export function reservedUntil(detail: string): string | null {
  const until = RESERVED.exec(detail)?.[1]
  if (!until || Number.isNaN(Date.parse(until))) return null
  return until
}

/**
 * Why a reserved unit can't leave, after "a unidade X", in local time.
 *
 * @example reservedWords("2026-12-17T18:10:00Z") // "está reservada num link de pagamento até 17/12 às 15:10"
 */
export function reservedWords(until: string): string {
  return `está reservada num link de pagamento até ${formatShortMoment(until)}`
}

import type { CardCharge } from "@/types/api"

// A card charge made in InfinitePay's app, as a payment row of the sale
// being made keeps it (saved with the draft). The server's charge is the
// truth; this is what must survive the app switch.

/**
 * Where the row's charge stands:
 * - `open`: made (or being made), the seller hasn't answered;
 * - `approved`: the money came in: it pays the row;
 * - `declined`, `refunded`, `used` (it paid another sale): it pays nothing
 *   here. The row keeps saying so until she charges again or changes how
 *   it is paid, so a failed card never passes for one charged elsewhere.
 */
export type RowChargeStatus =
  | "open"
  | "approved"
  | "declined"
  | "refunded"
  | "used"

export type RowCharge = {
  /** Saved before the request goes out: a lost answer replays this charge. */
  key: string
  amountCents: number
  installments: number
  /** `null` until the API answers; without `orderRef` nothing can be charged. */
  id: string | null
  orderRef: string | null
  /** InfinitePay's app was opened with it: the card may have been charged. */
  opened: boolean
  status: RowChargeStatus
  /** The sale it paid, when `used`. */
  saleId: string | null
}

/** The charge's status, as a row of a sale not made yet sees it. */
export function rowStatusOf(charge: CardCharge): RowChargeStatus {
  return charge.sale_id ? "used" : charge.status
}

/** The method of a charge: the API only makes card ones. */
export function cardMethodOf(
  charge: Pick<CardCharge, "method">
): "debit_card" | "credit_card" {
  return charge.method === "debit_card" ? "debit_card" : "credit_card"
}

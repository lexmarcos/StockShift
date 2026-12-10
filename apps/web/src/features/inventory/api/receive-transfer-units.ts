import { api } from "@/lib/api-client"
import type { Transfer } from "@/types/api"

import { transferSchema } from "./move-schemas"

/**
 * `POST /stock/transfers/{id}/receive`: the units entered stock at the
 * destination. A code received before is a no-op (so a retry is safe); a
 * code not in the transfer is a 409 naming it. Sent one code at a time by
 * the receive screen, so each answer lands on its own line; the screen
 * refetches stock when the scanner closes, not after every read.
 *
 * @example await receiveTransferUnits("t-1", ["7K3QX9M"])
 */
export function receiveTransferUnits(
  transferId: string,
  unitCodes: string[]
): Promise<Transfer> {
  return api.postFor(
    `/stock/transfers/${encodeURIComponent(transferId)}/receive`,
    { unit_codes: unitCodes },
    transferSchema
  )
}

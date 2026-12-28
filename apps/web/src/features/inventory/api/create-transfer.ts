import { api } from "@/lib/api-client"
import { OtherRecordAnswered } from "@/lib/sent-request"
import type { CreateTransferRequest, Transfer } from "@/types/api"

import { transferMadeBy } from "../utils/transfer-sending"
import { transferSchema } from "./move-schemas"

/**
 * `POST /stock/transfers`: the units leave the origin (in transit) until
 * the destination receives them. The same request again answers 200 with
 * the transfer already made, never a second one; another request with its
 * key is a 409 (`earlierRecordId`), or `OtherRecordAnswered` from an API
 * before that rule.
 *
 * @example const transfer = await createTransfer({ idempotency_key, from_store_id, to_store_id, unit_codes })
 */
export async function createTransfer(
  request: CreateTransferRequest
): Promise<Transfer> {
  const transfer = await api.postFor(
    "/stock/transfers",
    request,
    transferSchema
  )
  if (!transferMadeBy(request, transfer))
    throw new OtherRecordAnswered("transfer", transfer.id)
  return transfer
}

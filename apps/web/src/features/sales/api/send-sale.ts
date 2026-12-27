import type { CreateSaleRequest, Sale } from "@/types/api"

import { earlierSaleId, madeBy } from "../utils/earlier-sale"
import { createSale } from "./create-sale"
import { getSale } from "./get-sale"

/**
 * Sends a sale, or sends it again (`retry`). A retry says the same thing
 * but the day: the first send leaves "today" to the API's clock, the retry
 * names the day it was on the phone's. When those two were different days
 * (midnight, a phone with the wrong date) the API refuses the retry, naming
 * the sale the first send made: it is this one, so it is the answer.
 *
 * @example const sale = await sendSale(request, draft.uncertain)
 */
export async function sendSale(
  request: CreateSaleRequest,
  retry: boolean
): Promise<Sale> {
  try {
    return await createSale(request)
  } catch (error) {
    const earlierId = earlierSaleId(error)
    if (!retry || earlierId === null) throw error
    const earlier = await getSale(earlierId)
    if (madeBy(request, earlier)) return earlier
    throw error
  }
}

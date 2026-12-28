import { api } from "@/lib/api-client"
import { OtherRecordAnswered } from "@/lib/sent-request"
import type { CreateSaleRequest, Sale } from "@/types/api"

import { madeBy } from "../utils/earlier-sale"
import { saleSchema } from "./schemas"

/**
 * `POST /sales`: sells units in stock in one store. The server prices them
 * (the store's price now), applies the discount and checks the payments
 * add up to its total. The same request again answers 200 with the sale
 * already made, never a second one; another request with its key is a 409
 * (`earlierSaleId`). An API from before that rule answered with the other
 * sale: `OtherRecordAnswered`, or she would hear this one was made.
 *
 * @example const sale = await createSale({ store_id, idempotency_key, unit_codes, payments })
 */
export async function createSale(request: CreateSaleRequest): Promise<Sale> {
  const sale = await api.postFor("/sales", request, saleSchema)
  if (!madeBy(request, sale)) throw new OtherRecordAnswered("sale", sale.id)
  return sale
}

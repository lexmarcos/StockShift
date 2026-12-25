import { api } from "@/lib/api-client"
import type { UnitForSale } from "@/types/api"

import { unitForSaleSchema } from "./schemas"

/**
 * `GET /sales/units/{code}?store_id=[&sold_on=]`: what a scanned label is, its price
 * in the selling store now, and whether it can be sold there (`sellable`,
 * or `refusal` in English: "already sold", "expired on 2026-12-01"…).
 * `soldOn`: the day of a sale typed in later, which expiry is judged on
 * (absent = today). Nothing is locked: the sale decides. One request per label read, while
 * the camera stays open, so it's a plain call, not a cached query.
 *
 * @example await getUnitForSale("7K3QX9M", "store-natal")
 */
export function getUnitForSale(
  code: string,
  storeId: string,
  soldOn?: string
): Promise<UnitForSale> {
  const query = new URLSearchParams({
    store_id: storeId,
    ...(soldOn !== undefined && { sold_on: soldOn }),
  }).toString()
  return api.get(
    `/sales/units/${encodeURIComponent(code)}?${query}`,
    unitForSaleSchema
  )
}

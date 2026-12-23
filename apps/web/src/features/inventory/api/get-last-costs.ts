import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { LastCost } from "@/types/api"

const lastCostSchema: z.ZodType<LastCost> = z.object({
  variant_id: z.string(),
  unit_cost_cents: z.number().int().min(0).nullable(),
})

/**
 * `GET /stock/last-costs?variant_ids=a,b` (`stock.manage`): the newest unit
 * cost any entry of the company recorded for each variant, whatever store
 * received it, in the order asked; variants never received are absent, and
 * the cost is null without `costs.view`. At most 200 ids per call.
 */
export function getLastCosts(
  variantIds: readonly string[]
): Promise<LastCost[]> {
  const query = new URLSearchParams({ variant_ids: variantIds.join(",") })
  return api.get(
    `/stock/last-costs?${query.toString()}`,
    z.array(lastCostSchema)
  )
}

/**
 * The last recorded cost of one variant in cents (null: none, or hidden),
 * asked once per variant while fresh: scanning a box reads the same
 * barcode many times. Under `["stock", …]`, so recording an entry from this
 * phone asks again. No retries and `networkMode: "always"`: it only
 * prefills a line, so offline or on a failure it gives up at once and the
 * line keeps the phone's remembered cost.
 *
 * @example queryClient.fetchQuery(getLastCostQueryOptions(kaiak.id)) // 3990
 */
export function getLastCostQueryOptions(variantId: string) {
  return queryOptions({
    queryKey: ["stock", "last-costs", variantId],
    queryFn: async () => {
      const costs = await getLastCosts([variantId])
      const mine = costs.find((cost) => cost.variant_id === variantId)
      return mine?.unit_cost_cents ?? null
    },
    staleTime: 60_000,
    retry: false,
    networkMode: "always",
  })
}

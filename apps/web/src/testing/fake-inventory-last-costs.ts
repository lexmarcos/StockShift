import { HttpResponse, type HttpHandler } from "msw"

import { problem } from "@/testing/fake-http"
import { parseIdList, shownCost } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import { STOCK_MANAGE_MISSING } from "@/testing/fake-inventory-write-offs"
import type { LastCost } from "@/types/api"

// `GET /stock/last-costs` of FakeInventoryApi: the newest recorded cost per
// variant (apps/api/migrations/0028_last_costs.sql, app/last_costs.rs).

/** The API's `MAX_PRICE_VARIANTS`, which this read shares. */
const MAX_LAST_COST_VARIANTS = 200

export class InventoryLastCostRoutes {
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("get", "/stock/last-costs", "lastCosts", (c) => this.lastCosts(c)),
    ]
  }

  /**
   * `stock.manage` first, then the ids. Every entry of the company counts,
   * whatever stores she reaches; a variant asked twice answers once, never
   * received is absent; the cost only with `costs.view`.
   */
  private lastCosts(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const ids = parseIdList(
      "variant_ids",
      call.query.get("variant_ids"),
      MAX_LAST_COST_VARIANTS
    )
    if (typeof ids === "string") return problem(422, ids)
    const newest = this.newestCosts()
    const answer: LastCost[] = []
    for (const id of new Set(ids)) {
      const cents = newest.get(id)
      if (cents !== undefined)
        answer.push({
          variant_id: id,
          unit_cost_cents: shownCost(call.me, cents),
        })
    }
    return HttpResponse.json(answer)
  }

  /**
   * Variant → cost of its newest line: entries by `created_at`, then the
   * later recorded (the API breaks a tie by id; this fake's ids grow with
   * each record), then the later line of the entry.
   */
  private newestCosts(): Map<string, number> {
    const byTime = this.store.entries.toSorted((a, b) =>
      a.created_at.localeCompare(b.created_at)
    )
    const newest = new Map<string, number>()
    for (const entry of byTime)
      for (const item of entry.items)
        if (item.unit_cost_cents !== null)
          newest.set(item.variant.id, item.unit_cost_cents)
    return newest
  }
}

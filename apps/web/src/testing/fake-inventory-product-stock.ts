import { HttpResponse, type HttpHandler } from "msw"

import { problem } from "@/testing/fake-http"
import { parseIdList } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import type { ProductStock } from "@/types/api"

// `GET /stock/products` of FakeInventoryApi: stock per product for a page
// of the product list (apps/api/crates/inventory/module/src/app/
// product_stock.rs).

/** The API's `MAX_STOCK_PRODUCTS`: the catalog's largest page. */
const MAX_STOCK_PRODUCTS = 100

export class InventoryProductStockRoutes {
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("get", "/stock/products", "productStock", (c) => this.productStock(c)),
    ]
  }

  /**
   * One entry per asked product of the company, in the order asked (a
   * repeat once), zeros included; unknown ids are absent. Units in stock in
   * the stores she reaches (only `store_id`'s when given: a store she can't
   * reach or an unknown one counts zeros, never a 404), of every variant
   * (archived too), expired included; lots = distinct lots among them.
   */
  private productStock(call: InventoryCall): Response {
    const ids = parseIdList(
      "product_ids",
      call.query.get("product_ids"),
      MAX_STOCK_PRODUCTS
    )
    if (typeof ids === "string") return problem(422, ids)
    const only = call.query.get("store_id")
    const answer: ProductStock[] = []
    for (const id of new Set(ids)) {
      const variants = this.store.productVariantIds(id)
      if (variants)
        answer.push(this.stockOf(id, variants, call.me.user_id, only))
    }
    return HttpResponse.json(answer)
  }

  private stockOf(
    productId: string,
    variantIds: readonly string[],
    userId: string,
    only: string | null
  ): ProductStock {
    const units = this.store.units.filter(
      (u) =>
        u.status === "in_stock" &&
        u.storeId !== null &&
        (only === null || u.storeId === only) &&
        variantIds.includes(u.variantId) &&
        this.store.canAccess(userId, u.storeId)
    )
    return {
      product_id: productId,
      in_stock: units.length,
      lots: new Set(units.map((u) => u.lotId)).size,
    }
  }
}

import { useQueries } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { activeStores } from "@/lib/reachable-stores"
import type { Store, StorePrice } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { getStorePricesQueryOptions } from "../api/get-store-prices"
import { useStores } from "../api/get-stores"
import { StorePriceOverlay } from "./store-price-overlay"

type PriceTask = { store: Store; price: StorePrice }

/**
 * Each store's effective price for a product's variants: one request per
 * store for all of them (the same query for every variant's section).
 */
function usePricesByStore(
  stores: readonly Store[],
  variantIds: readonly string[]
) {
  return useQueries({
    queries: stores.map((store) =>
      getStorePricesQueryOptions(store.id, variantIds)
    ),
  })
}

/**
 * Under a variant's price on the product page: what it sells for in each
 * store (its own price or the default), and — with `stores.manage` — "Preço
 * desta loja" to change it. Nothing when she reaches no store. Composed in
 * by `app/routes` (the catalog doesn't know about stores).
 *
 * @example <StorePrices variantId="v1" variantIds={["v1", "v2"]} defaultPriceCents={6990} subject="Kaiak · 25 ml" />
 */
export function StorePrices(props: {
  variantId: string
  variantIds: readonly string[]
  defaultPriceCents: number
  subject: string
}) {
  const canManage = hasPermission(useUser(), PERMISSIONS.storesManage)
  const stores = useStores()
  const active = activeStores(stores.data ?? [])
  const prices = usePricesByStore(active, props.variantIds)
  const { task, key, start, overlay } = useOverlayTask<PriceTask>()
  if (active.length === 0) return null
  const rows = active.flatMap((store, index) => {
    const price = prices[index]?.data?.find(
      (p) => p.variant_id === props.variantId
    )
    return price ? [{ store, price }] : []
  })
  if (rows.length === 0) return null
  return (
    <section
      aria-label={`Preço por loja de ${props.subject}`}
      className="flex flex-col border-t pt-2"
    >
      <ul className="flex flex-col">
        {rows.map(({ store, price }) => (
          <li
            key={store.id}
            className="flex min-h-11 items-center justify-between gap-3 py-1"
          >
            <span className="flex min-w-0 flex-col">
              <span className="text-base">{store.name}</span>
              <span className="text-sm text-muted-foreground">
                {price.overridden ? "Preço desta loja" : "Preço padrão"}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <span className="text-base tabular-nums">
                {formatBrl(price.sale_price_cents)}
              </span>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Alterar preço em ${store.name}`}
                  onClick={() => start({ store, price })}
                >
                  Alterar
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {task && (
        <StorePriceOverlay
          key={key}
          {...overlay}
          store={task.store}
          variantId={props.variantId}
          subject={props.subject}
          priceCents={task.price.sale_price_cents}
          defaultPriceCents={props.defaultPriceCents}
          overridden={task.price.overridden}
        />
      )}
    </section>
  )
}

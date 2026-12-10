import { Skeleton } from "@/components/ui/skeleton"
import { useCurrentStore } from "@/lib/current-store"

import { useProductStock } from "../api/get-product-stock"
import { stockWords } from "../utils/stock-words"

/**
 * Under a product's price in the list: its stock in the current store,
 * "12 un. · 3 lotes" in tabular figures, or "Sem estoque" (muted, in
 * words). `pageIds` are the ids of the product's page: every row of a page
 * shares one request. Nothing at all for someone without a store (no
 * request either), and nothing when the request fails: the list works
 * without it. Composed in by `app/routes` (the catalog doesn't know about
 * stock).
 *
 * @example <ProductStockLine productId="p-1" pageIds={["p-1", "p-2"]} />
 */
export function ProductStockLine(props: {
  productId: string
  pageIds: readonly string[]
}) {
  const { store } = useCurrentStore()
  if (store === null) return null
  return <StoreStockLine {...props} storeId={store.id} />
}

function StoreStockLine(props: {
  productId: string
  pageIds: readonly string[]
  storeId: string
}) {
  const stock = useProductStock(props.pageIds, props.storeId)
  if (stock.isError) return null
  if (stock.isPending)
    return (
      <Skeleton
        aria-hidden
        data-testid="product-stock-loading"
        className="h-5 w-24 motion-reduce:animate-none"
      />
    )
  const entry = stock.data.find((s) => s.product_id === props.productId)
  if (!entry) return null
  if (entry.in_stock === 0)
    return (
      <span className="text-sm whitespace-nowrap text-muted-foreground">
        Sem estoque
      </span>
    )
  const words = stockWords(entry)
  return (
    <span className="text-sm whitespace-nowrap tabular-nums">
      <span aria-hidden>{words.shown}</span>
      <span className="sr-only">{words.spoken}</span>
    </span>
  )
}

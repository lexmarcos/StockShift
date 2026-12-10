import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"
import type { VariantStock } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { unitCount, variantTitle } from "@/utils/variant-words"

import { useVariantStock } from "../api/get-variant-stock"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { ExpiryNote } from "./expiry-note"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

type StoreStock = VariantStock["stores"][number]

/** One store as a shelf label: its price large, units, and the lots by expiry. */
function StoreLabel({ stock, today }: { stock: StoreStock; today: string }) {
  return (
    <article
      aria-label={stock.store.name}
      className="flex flex-col gap-3 rounded-xl border bg-card px-4 pt-3 pb-4 text-card-foreground"
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 className="text-base font-medium">{stock.store.name}</h2>
        <span className="flex flex-col items-end gap-0.5 text-right">
          <span className="text-base tabular-nums">
            {stock.in_stock > 0 ? unitCount(stock.in_stock) : "Sem estoque"}
          </span>
          {stock.in_transit > 0 && (
            <span className="text-sm text-muted-foreground tabular-nums">
              +{stock.in_transit} a caminho
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        <p className="text-3xl font-medium tracking-tight tabular-nums">
          {formatBrl(stock.sale_price_cents)}
        </p>
        <p className="text-sm text-muted-foreground">
          {stock.overridden ? "Preço desta loja" : "Preço padrão"}
        </p>
      </div>
      {stock.lots.length > 0 && (
        <ul
          aria-label={`Lotes em ${stock.store.name}`}
          className="flex flex-col border-t"
        >
          {stock.lots.map(({ lot, in_stock }) => (
            <li
              key={lot.id}
              className="flex items-start justify-between gap-4 border-b py-2 last:border-b-0"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-base">
                  {lot.code ? `Lote ${lot.code}` : "Sem lote"}
                </span>
                <ExpiryNote expiresOn={lot.expires_on} today={today} />
              </span>
              <span className="shrink-0 text-base tabular-nums">
                {in_stock} un.
              </span>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

/**
 * The current store's label first (where she is), the others after, in
 * the API's order.
 *
 * @example currentStoreFirst(stock.stores, "store-jandu")
 */
export function currentStoreFirst(
  stores: readonly StoreStock[],
  currentId: string | null
): StoreStock[] {
  const here = stores.filter((s) => s.store.id === currentId)
  return [...here, ...stores.filter((s) => s.store.id !== currentId)]
}

function VariantStockContent({ stock }: { stock: VariantStock }) {
  const today = companyToday()
  const currentId = useCurrentStore().store?.id ?? null
  const total = stock.stores.reduce((sum, s) => sum + s.in_stock, 0)
  return (
    <Page
      title={variantTitle(stock.variant)}
      description={[stock.variant.product.brand?.name, unitCount(total)]
        .filter(Boolean)
        .join(" · ")}
      back={BACK}
    >
      <div className="flex flex-col gap-3">
        {currentStoreFirst(stock.stores, currentId).map((store) => (
          <StoreLabel key={store.store.id} stock={store} today={today} />
        ))}
      </div>
      <Link
        to={paths.catalog.product.getHref(stock.variant.product.id)}
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Ver produto
      </Link>
    </Page>
  )
}

/**
 * One variant's stock in each store she reaches, the current store first:
 * the price there (this store's or the default), units in stock, and its
 * lots with expiry.
 *
 * @example <VariantStockScreen variantId={id} />
 */
export function VariantStockScreen({ variantId }: { variantId: string }) {
  return (
    <QueryPage
      describe={inventoryErrorMessage}
      query={useVariantStock(variantId)}
      title="Estoque do produto"
      back={BACK}
    >
      {(stock) => <VariantStockContent stock={stock} />}
    </QueryPage>
  )
}

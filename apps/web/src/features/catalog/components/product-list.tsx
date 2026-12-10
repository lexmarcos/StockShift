import { PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { ListFailure } from "@/components/feedback/list-states"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import type { ProductPage } from "@/types/api"

import { useProducts } from "../api/get-products"
import type { ProductFilters } from "../api/get-products"
import { activeFilterCount } from "../hooks/use-product-filters"
import { ProductRow } from "./product-row"
import { SetupSuggestions } from "./setup-suggestions"

function ProductListSkeleton() {
  return (
    <output className="flex flex-col overflow-hidden rounded-2xl border">
      <span className="sr-only">Carregando produtos</span>
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0"
        >
          <Skeleton className="size-14 rounded-xl motion-reduce:animate-none" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-5 w-40 motion-reduce:animate-none" />
            <Skeleton className="h-4 w-24 motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </output>
  )
}

/** "Cadastrar produto", a real link that looks like the primary button. */
export function NewProductLink() {
  return (
    <Link
      to={paths.catalog.newProduct.getHref()}
      className={buttonVariants({ size: "lg" })}
    >
      <HugeiconsIcon icon={PlusSignIcon} data-icon="inline-start" aria-hidden />
      Cadastrar produto
    </Link>
  )
}

function EmptyCatalog({ canManage }: { canManage: boolean }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-start gap-2 rounded-2xl border border-dashed px-4 py-6">
        <p className="text-lg font-medium">Nenhum produto ainda</p>
        <p className="text-base text-muted-foreground">
          {canManage
            ? "Cadastre o primeiro: nome, preço e uma foto bastam para começar."
            : "Quando alguém cadastrar produtos, eles aparecem aqui."}
        </p>
      </div>
      {canManage && <SetupSuggestions />}
    </div>
  )
}

function NoMatch({
  filters,
  onClear,
}: {
  filters: ProductFilters
  onClear: () => void
}) {
  const onlyArchived =
    filters.archived && !filters.search && activeFilterCount(filters) === 1
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-dashed px-4 py-6">
      <p className="text-lg font-medium">
        {onlyArchived
          ? "Nenhum produto arquivado"
          : "Nenhum produto encontrado"}
      </p>
      <Button variant="outline" size="lg" onClick={onClear}>
        {onlyArchived ? "Ver produtos ativos" : "Limpar busca e filtros"}
      </Button>
    </div>
  )
}

/**
 * What the route adds under a row's price (the inventory's stock line):
 * the product and the ids of the page it came in, so a slot can ask for a
 * whole page at once.
 */
export type RenderProductStock = (
  productId: string,
  pageIds: readonly string[]
) => ReactNode

/**
 * Each listed product with the ids of its own page: a page's rows share
 * one array, so a page loaded later never changes an earlier page's ids.
 */
function rowsByPage(pages: readonly ProductPage[]) {
  return pages.flatMap((page) => {
    const pageIds = page.items.map((product) => product.id)
    return page.items.map((product) => ({ product, pageIds }))
  })
}

/**
 * The products matching `filters`, 30 at a time. "Carregar mais" instead of
 * infinite scroll: the footer and the tab bar stay reachable, it works the
 * same with a keyboard or a screen reader, and she sees where she is.
 * `renderStock` fills each row's stock line (composed in by the route).
 *
 * @example <ProductList filters={filters} canManage onClear={clear} renderStock={(id, pageIds) => …} />
 */
export function ProductList(props: {
  filters: ProductFilters
  canManage: boolean
  onClear: () => void
  renderStock?: RenderProductStock
}) {
  const products = useProducts(props.filters)
  if (products.isPending) return <ProductListSkeleton />
  if (products.isError)
    return (
      <ListFailure
        error={products.error}
        onRetry={() => void products.refetch()}
      />
    )
  const rows = rowsByPage(products.data.pages)
  const filtered =
    Boolean(props.filters.search) || activeFilterCount(props.filters) > 0
  if (rows.length === 0 && !filtered)
    return <EmptyCatalog canManage={props.canManage} />
  if (rows.length === 0)
    return <NoMatch filters={props.filters} onClear={props.onClear} />
  return (
    <div className="flex flex-col items-stretch gap-4">
      <ul
        aria-label="Produtos"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {rows.map(({ product, pageIds }) => (
          <ProductRow
            key={product.id}
            product={product}
            stock={props.renderStock?.(product.id, pageIds)}
          />
        ))}
      </ul>
      {products.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          disabled={products.isFetchingNextPage}
          aria-busy={products.isFetchingNextPage}
          onClick={() => void products.fetchNextPage()}
        >
          {products.isFetchingNextPage && <Spinner data-icon="inline-start" />}
          {products.isFetchingNextPage ? "Carregando" : "Carregar mais"}
        </Button>
      )}
    </div>
  )
}

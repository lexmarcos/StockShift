import { Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { useDebounced } from "@/hooks/use-debounced"
import type { VariantRef } from "@/types/api"
import { isValidGtin, normalizeBarcode } from "@/utils/gtin"

import type { CatalogLookup, ProductChoice } from "../catalog-lookup"

const rowClass =
  "flex min-h-14 w-full flex-col items-start justify-center gap-0.5 px-4 py-3 text-left transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"

/**
 * Nothing found: register it (a typed barcode goes along as the code, other
 * text as the name), then back here.
 */
function NoProductFound(props: { catalog: CatalogLookup; search: string }) {
  const code = normalizeBarcode(props.search)
  const href = isValidGtin(code)
    ? props.catalog.newProductHref(code)
    : props.catalog.newProductHref(null, props.search)
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-base">Nenhum produto encontrado.</p>
      {href && (
        <Link to={href} className={buttonVariants({ variant: "outline" })}>
          Cadastrar produto
        </Link>
      )}
    </div>
  )
}

function ProductResults(props: {
  catalog: CatalogLookup
  text: string
  onOpen: (product: ProductChoice) => void
}) {
  const search = props.text.trim()
  const results = useQuery({
    queryKey: ["catalog-lookup", "search", search],
    queryFn: () => props.catalog.searchProducts(search),
    enabled: search.length > 0,
  })
  if (search === "")
    return (
      <p className="text-base text-muted-foreground">
        Digite parte do nome, da variação ou o código de barras.
      </p>
    )
  if (results.isPending) return <ListSkeleton label="Buscando produtos" />
  if (results.isError)
    return (
      <ListFailure
        error={results.error}
        onRetry={() => void results.refetch()}
      />
    )
  if (results.data.length === 0)
    return <NoProductFound catalog={props.catalog} search={search} />
  return (
    <ul
      aria-label="Produtos encontrados"
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {results.data.map((product) => (
        <li key={product.id} className="border-b last:border-b-0">
          <button
            type="button"
            className={rowClass}
            onClick={() => props.onOpen(product)}
          >
            <span className="text-base font-medium">{product.name}</span>
            {product.brand && (
              <span className="text-sm text-muted-foreground">
                {product.brand}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

function VariantChoices(props: {
  catalog: CatalogLookup
  product: ProductChoice
  onPick: (variant: VariantRef) => void
}) {
  const variants = useQuery({
    queryKey: ["catalog-lookup", "variants", props.product.id],
    queryFn: () => props.catalog.productVariants(props.product.id),
  })
  const { onPick } = props
  const only = variants.data?.length === 1 ? variants.data[0] : undefined
  const picked = useRef(false)
  // A product without variations goes straight in (once: the overlay is
  // closing, and re-renders on the way out must not add it again).
  useEffect(() => {
    if (!only || picked.current) return
    picked.current = true
    onPick(only)
  }, [only, onPick])
  if (variants.isPending || only)
    return <ListSkeleton label="Carregando variações" />
  if (variants.isError)
    return (
      <ListFailure
        error={variants.error}
        onRetry={() => void variants.refetch()}
      />
    )
  return (
    <ul
      aria-label="Variações"
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {variants.data.map((variant) => (
        <li key={variant.id} className="border-b last:border-b-0">
          <button
            type="button"
            className={rowClass}
            onClick={() => onPick(variant)}
          >
            <span className="text-base font-medium">
              {variant.label ?? props.product.name}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * "Buscar produto" for an entry: search the catalog, pick the product, then
 * its variation (a simple product goes straight in). One overlay: picking a
 * product replaces the results with its variations.
 *
 * @example <ProductSearchOverlay {...overlay} catalog={catalog} onPick={add} />
 */
export function ProductSearchOverlay({
  catalog,
  onPick,
  ...overlay
}: OverlayTaskProps & {
  catalog: CatalogLookup
  onPick: (variant: VariantRef) => void
}) {
  const [text, setText] = useState("")
  const settled = useDebounced(text)
  const [product, setProduct] = useState<ProductChoice | null>(null)
  return (
    <ResponsiveOverlay
      {...overlay}
      title={product ? product.name : "Buscar produto"}
      description={product ? "Qual variação chegou?" : undefined}
      footer={
        product && (
          <Button variant="outline" size="lg" onClick={() => setProduct(null)}>
            Voltar à busca
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {product ? (
          <VariantChoices catalog={catalog} product={product} onPick={onPick} />
        ) : (
          <>
            <InputGroup>
              <InputGroupAddon>
                <HugeiconsIcon icon={Search01Icon} aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                aria-label="Buscar produto"
                placeholder="Nome, variação ou código"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </InputGroup>
            <ProductResults
              catalog={catalog}
              text={settled}
              onOpen={setProduct}
            />
          </>
        )}
      </div>
    </ResponsiveOverlay>
  )
}

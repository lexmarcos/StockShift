import type { ReactNode } from "react"
import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { ApiError } from "@/lib/api-client"
import type { Product } from "@/types/api"

import { useProduct } from "../api/get-product"

function ProductNotFound() {
  return (
    <Page
      title="Produto não encontrado"
      back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
    >
      <div className="flex flex-col items-start gap-4">
        <p className="text-base text-muted-foreground">
          O endereço pode estar errado, ou o produto é de outra empresa.
        </p>
        <Link
          to={paths.catalog.products.getHref()}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Ver todos os produtos
        </Link>
      </div>
    </Page>
  )
}

/**
 * Loads one product for a page: placeholder while loading, "não
 * encontrado" for a 404, a retry otherwise; `children` once it's there.
 *
 * @example <ProductLoader productId={id} title="Produto">{(product) => <ProductDetail product={product} />}</ProductLoader>
 */
export function ProductLoader(props: {
  productId: string
  title: string
  children: (product: Product) => ReactNode
}) {
  const product = useProduct(props.productId)
  if (product.isPending)
    return (
      <Page
        title={props.title}
        back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
      >
        <ListSkeleton label="Carregando produto" />
      </Page>
    )
  if (product.isError) {
    if (product.error instanceof ApiError && product.error.status === 404)
      return <ProductNotFound />
    return (
      <Page
        title={props.title}
        back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
      >
        <ListFailure
          error={product.error}
          onRetry={() => void product.refetch()}
        />
      </Page>
    )
  }
  return props.children(product.data)
}

import {
  Archive02Icon,
  Clock01Icon,
  PencilEdit01Icon,
  RepeatIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { Product, Variant } from "@/types/api"

import { useArchiveActions } from "../hooks/use-archive-actions"
import { useCanManageCatalog } from "../hooks/use-can-manage-catalog"
import { categoryPath } from "../utils/category-options"
import { PriceHistoryOverlay } from "./price-history-overlay"
import { ProductPhotos } from "./product-photos"
import { VariantLabel } from "./variant-label"

type HistoryTask = { variantId: string; subject: string }
type Start = (task: HistoryTask) => void

/**
 * What another feature shows on each variation's label (the price in each
 * store), composed in `app/routes`. `subject` names the variation in words.
 */
export type RenderVariantExtra = (
  variant: Variant,
  subject: string
) => ReactNode

function ProductFacts({ product }: { product: Product }) {
  const rows: Array<[string, string]> = []
  if (product.brand) rows.push(["Marca", product.brand.name])
  if (product.category) rows.push(["Categoria", categoryPath(product.category)])
  if (product.tags.length > 0)
    rows.push([
      "Características",
      product.tags.map((tag) => tag.name).join(", "),
    ])
  if (rows.length === 0 && !product.description) return null
  return (
    <div className="flex flex-col gap-4">
      {rows.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-base">
          {rows.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {product.description && (
        <p className="max-w-prose text-base whitespace-pre-line">
          {product.description}
        </p>
      )}
    </div>
  )
}

function variantActions(
  variant: Variant,
  options: {
    canArchive: boolean
    subject: string
    start: Start
    toggle: (v: Variant) => void
  }
): MenuAction[] {
  const actions: MenuAction[] = [
    {
      id: "history",
      label: "Histórico de preço",
      icon: Clock01Icon,
      onSelect: () =>
        options.start({ variantId: variant.id, subject: options.subject }),
    },
  ]
  if (options.canArchive)
    actions.push({
      id: "archive",
      label: variant.archived ? "Reativar variação" : "Arquivar variação",
      icon: variant.archived ? RepeatIcon : Archive02Icon,
      onSelect: () => options.toggle(variant),
    })
  return actions
}

/**
 * Price, net content and barcodes. A simple product: one label, no "variação"
 * anywhere. With variations: one label each, and archived ones below.
 */
function Pricing({
  product,
  start,
  extra,
}: {
  product: Product
  start: Start
  extra?: RenderVariantExtra
}) {
  const canManage = useCanManageCatalog()
  const { toggleVariant, pendingVariantId } = useArchiveActions()
  const active = product.variants.filter((v) => !v.archived)
  const archived = product.variants.filter((v) => v.archived)
  const only = active[0]
  if (
    only &&
    active.length === 1 &&
    only.label == null &&
    archived.length === 0
  )
    return (
      <section className="flex flex-col gap-3">
        <VariantLabel
          variant={only}
          title="Preço de venda"
          footer={extra?.(only, product.name)}
          actions={
            <Button
              variant="ghost"
              onClick={() =>
                start({ variantId: only.id, subject: product.name })
              }
            >
              <HugeiconsIcon
                icon={Clock01Icon}
                data-icon="inline-start"
                aria-hidden
              />
              Histórico de preço
            </Button>
          }
        />
      </section>
    )
  const card = (variant: Variant) => {
    const title = variant.label ?? "Sem nome"
    const subject = `${product.name} · ${title}`
    const canArchive = canManage && (variant.archived || active.length > 1)
    return (
      <li key={variant.id}>
        <VariantLabel
          variant={variant}
          title={title}
          pending={pendingVariantId === variant.id}
          footer={variant.archived ? undefined : extra?.(variant, subject)}
          actions={
            <ActionMenu
              label={`Ações de ${title}`}
              actions={variantActions(variant, {
                canArchive,
                subject,
                start,
                toggle: toggleVariant,
              })}
            />
          }
        />
      </li>
    )
  }
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-medium">Variações</h2>
      <ul className="flex flex-col gap-3">{active.map(card)}</ul>
      {archived.length > 0 && (
        <>
          <h3 className="text-sm font-medium text-muted-foreground">
            Arquivadas
          </h3>
          <ul aria-label="Variações arquivadas" className="flex flex-col gap-3">
            {archived.map(card)}
          </ul>
        </>
      )}
    </section>
  )
}

function ArchiveSection({ product }: { product: Product }) {
  const { toggleProduct, productPending } = useArchiveActions()
  return (
    <section className="flex flex-col items-start gap-2 border-t pt-6">
      <p className="text-base text-muted-foreground">
        {product.archived
          ? "Arquivado: não aparece na lista nem nas buscas. Reative para vender de novo."
          : "Arquivar tira o produto da lista sem apagar o histórico. Dá para reativar."}
      </p>
      <Button
        variant="outline"
        size="lg"
        disabled={productPending}
        aria-busy={productPending}
        onClick={() => toggleProduct(product)}
      >
        <HugeiconsIcon
          icon={product.archived ? RepeatIcon : Archive02Icon}
          data-icon="inline-start"
          aria-hidden
        />
        {product.archived ? "Reativar produto" : "Arquivar produto"}
      </Button>
    </section>
  )
}

/**
 * One product: photos, facts, prices as shelf labels with their history,
 * and (with `catalog.manage`) edit and archive. `renderVariantExtra` adds
 * to each active variation's label (the inventory's price per store).
 *
 * @example <ProductDetailScreen product={product} renderVariantExtra={storePrices} />
 */
export function ProductDetailScreen({
  product,
  renderVariantExtra,
}: {
  product: Product
  renderVariantExtra?: RenderVariantExtra
}) {
  const canManage = useCanManageCatalog()
  const { task, key, start, overlay } = useOverlayTask<HistoryTask>()
  return (
    <Page
      title={product.name}
      description={product.archived ? "Arquivado" : undefined}
      back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
      primaryAction={
        canManage && (
          <Link
            to={paths.catalog.editProduct.getHref(product.id)}
            className={buttonVariants({ size: "lg" })}
          >
            <HugeiconsIcon
              icon={PencilEdit01Icon}
              data-icon="inline-start"
              aria-hidden
            />
            Editar produto
          </Link>
        )
      }
    >
      <ProductPhotos photos={product.photos} productName={product.name} />
      <ProductFacts product={product} />
      <Pricing product={product} start={start} extra={renderVariantExtra} />
      {canManage && <ArchiveSection product={product} />}
      {task && <PriceHistoryOverlay key={key} {...overlay} {...task} />}
    </Page>
  )
}

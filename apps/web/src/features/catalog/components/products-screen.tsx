import { Cancel01Icon, FilterHorizontalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useCallback } from "react"
import { Link } from "react-router"

import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"

import { useBrands } from "../api/get-brands"
import { useCategories } from "../api/get-categories"
import type { ProductFilters } from "../api/get-products"
import { useCanManageCatalog } from "../hooks/use-can-manage-catalog"
import {
  activeFilterCount,
  useProductFilters,
} from "../hooks/use-product-filters"
import { categoryOptions } from "../utils/category-options"
import { FiltersOverlay } from "./filters-overlay"
import {
  NewProductLink,
  ProductList,
  type RenderProductStock,
} from "./product-list"
import { ProductSearch } from "./product-search"
import { ScanToFindButton } from "./scan-to-find"

type Chip = { key: keyof ProductFilters; label: string }

/** The filters in use as removable chips, named in words. */
function useFilterChips(filters: ProductFilters): Chip[] {
  const brands = useBrands()
  const categories = useCategories()
  const chips: Chip[] = []
  if (filters.brand_id) {
    const brand = brands.data?.find((b) => b.id === filters.brand_id)
    chips.push({ key: "brand_id", label: brand?.name ?? "Marca" })
  }
  if (filters.category_id) {
    const option = categoryOptions(categories.data ?? []).find(
      (o) => o.value === filters.category_id
    )
    chips.push({ key: "category_id", label: option?.label ?? "Categoria" })
  }
  if (filters.tag) chips.push({ key: "tag", label: filters.tag })
  if (filters.archived) chips.push({ key: "archived", label: "Arquivados" })
  return chips
}

function FilterChips(props: {
  filters: ProductFilters
  onRemove: (key: keyof ProductFilters) => void
}) {
  const chips = useFilterChips(props.filters)
  if (chips.length === 0) return null
  return (
    <ul aria-label="Filtros em uso" className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <li key={chip.key}>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Remover filtro ${chip.label}`}
            onClick={() => props.onRemove(chip.key)}
          >
            {chip.label}
            <HugeiconsIcon
              icon={Cancel01Icon}
              data-icon="inline-end"
              aria-hidden
            />
          </Button>
        </li>
      ))}
    </ul>
  )
}

function TaxonomyLinks() {
  const link = buttonVariants({ variant: "outline", size: "sm" })
  return (
    <nav aria-label="Organizar produtos" className="flex gap-2">
      <Link to={paths.catalog.brands.getHref()} className={link}>
        Marcas
      </Link>
      <Link to={paths.catalog.categories.getHref()} className={link}>
        Categorias
      </Link>
    </nav>
  )
}

/**
 * "Produtos": search (name, variation, barcode — typed, or scanned to open
 * the product that has it), filters in the URL, the
 * list 30 at a time, and the way to brands and categories. "Cadastrar
 * produto" needs `catalog.manage`; it sits at the bottom on phones.
 * `renderStock` is the rows' stock line (see `ProductList`).
 *
 * @example <ProductsScreen renderStock={(id, pageIds) => …} />
 */
export function ProductsScreen(props: { renderStock?: RenderProductStock }) {
  const canManage = useCanManageCatalog()
  const { filters, setFilters } = useProductFilters()
  const { task, key, start, overlay } = useOverlayTask<"filters">()
  const search = useCallback(
    (text: string) => setFilters({ ...filters, search: text || undefined }),
    [filters, setFilters]
  )
  const count = activeFilterCount(filters)
  return (
    <Page title="Produtos" primaryAction={canManage && <NewProductLink />}>
      <div className="flex flex-col gap-3">
        <TaxonomyLinks />
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <ProductSearch value={filters.search ?? ""} onSearch={search} />
          </div>
          <ScanToFindButton canManage={canManage} />
          <Button variant="outline" onClick={() => start("filters")}>
            <HugeiconsIcon
              icon={FilterHorizontalIcon}
              data-icon="inline-start"
              aria-hidden
            />
            {count > 0 ? `Filtros (${count})` : "Filtros"}
          </Button>
        </div>
        <FilterChips
          filters={filters}
          onRemove={(chip) => setFilters({ ...filters, [chip]: undefined })}
        />
      </div>
      <ProductList
        filters={filters}
        canManage={canManage}
        onClear={() => setFilters({})}
        renderStock={props.renderStock}
      />
      {task === "filters" && (
        <FiltersOverlay
          key={key}
          {...overlay}
          filters={filters}
          onApply={setFilters}
        />
      )}
    </Page>
  )
}

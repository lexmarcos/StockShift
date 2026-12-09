import { useCallback, useMemo } from "react"
import { useSearchParams } from "react-router"

import type { ProductFilters } from "../api/get-products"

// The list's search and filters live in the URL (CLAUDE.md "State"): a
// reload, the back button or a shared link shows the same list. Parameter
// names are pt-BR because people see them.
const PARAM = {
  search: "busca",
  brand: "marca",
  category: "categoria",
  tag: "caracteristica",
  archived: "arquivados",
} as const

/**
 * The filters a URL query holds.
 *
 * @example filtersFromParams(new URLSearchParams("busca=kaiak&arquivados=1")) // { search: "kaiak", archived: true }
 */
export function filtersFromParams(params: URLSearchParams): ProductFilters {
  const filters: ProductFilters = {}
  const search = params.get(PARAM.search)?.trim()
  if (search) filters.search = search
  const brand = params.get(PARAM.brand)
  if (brand) filters.brand_id = brand
  const category = params.get(PARAM.category)
  if (category) filters.category_id = category
  const tag = params.get(PARAM.tag)
  if (tag) filters.tag = tag
  if (params.get(PARAM.archived) === "1") filters.archived = true
  return filters
}

/**
 * The URL query for `filters` (only what's set).
 *
 * @example paramsFromFilters({ brand_id: "b-1" }).toString() // "marca=b-1"
 */
export function paramsFromFilters(filters: ProductFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.search) params.set(PARAM.search, filters.search)
  if (filters.brand_id) params.set(PARAM.brand, filters.brand_id)
  if (filters.category_id) params.set(PARAM.category, filters.category_id)
  if (filters.tag) params.set(PARAM.tag, filters.tag)
  if (filters.archived) params.set(PARAM.archived, "1")
  return params
}

/** How many filters (not the search) are on, for "Filtros (2)". */
export function activeFilterCount(filters: ProductFilters): number {
  return [
    filters.brand_id,
    filters.category_id,
    filters.tag,
    filters.archived,
  ].filter(Boolean).length
}

/**
 * Reads and writes the list's filters in the URL. Writes replace the
 * history entry: typing a search shouldn't fill the back button.
 *
 * @example const { filters, setFilters } = useProductFilters()
 */
export function useProductFilters() {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => filtersFromParams(params), [params])
  const setFilters = useCallback(
    (next: ProductFilters) =>
      setParams(paramsFromFilters(next), { replace: true }),
    [setParams]
  )
  return { filters, setFilters }
}

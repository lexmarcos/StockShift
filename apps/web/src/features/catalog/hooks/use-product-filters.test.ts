import { describe, expect, it } from "vitest"

import {
  activeFilterCount,
  filtersFromParams,
  paramsFromFilters,
} from "./use-product-filters"

describe("product filters in the URL", () => {
  it("round-trips every filter through pt-BR parameter names", () => {
    const filters = {
      search: "kaiak",
      brand_id: "b-1",
      category_id: "c-1",
      tag: "Doce",
      archived: true,
    }
    const params = paramsFromFilters(filters)
    expect(params.toString()).toBe(
      "busca=kaiak&marca=b-1&categoria=c-1&caracteristica=Doce&arquivados=1"
    )
    expect(filtersFromParams(params)).toEqual(filters)
  })

  it("leaves out what isn't set, including a blank search", () => {
    expect(
      filtersFromParams(new URLSearchParams("busca=++&arquivados=0"))
    ).toEqual({})
    expect(paramsFromFilters({}).toString()).toBe("")
  })

  it("counts the filters in use, not the search", () => {
    expect(
      activeFilterCount({ search: "x", brand_id: "b", archived: true })
    ).toBe(2)
  })
})

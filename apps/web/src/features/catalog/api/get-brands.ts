import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Brand } from "@/types/api"

import { brandSchema } from "./schemas"

/** The API's limit for brand, category and tag names (`MAX_NAME_CHARS`). */
export const MAX_CATALOG_NAME_LENGTH = 60

/** Brand and category names: what the forms accept (the API trims too). */
export const catalogNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(
    MAX_CATALOG_NAME_LENGTH,
    `Use até ${MAX_CATALOG_NAME_LENGTH} caracteres.`
  )

export const brandInputSchema = z.object({ name: catalogNameSchema })
export type BrandInput = z.infer<typeof brandInputSchema>

/** `GET /catalog/brands`: the company's brands, sorted by name. */
export function getBrands(): Promise<Brand[]> {
  return api.get("/catalog/brands", z.array(brandSchema))
}

export function getBrandsQueryOptions() {
  return queryOptions({ queryKey: ["brands"], queryFn: getBrands })
}

/** @example const { data: brands } = useBrands() */
export function useBrands() {
  return useQuery(getBrandsQueryOptions())
}

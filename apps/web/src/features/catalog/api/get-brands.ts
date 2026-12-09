import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"

import type { Brand } from "../types"
import { brandSchema } from "./schemas"

/** Brand and category names: what the forms accept (the API trims too). */
export const catalogNameSchema = z
  .string()
  .trim()
  .min(1, "Informe o nome.")
  .max(80, "Use até 80 caracteres.")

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

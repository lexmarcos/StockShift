import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CategoryNode } from "@/types/api"

import { categoryNodeSchema } from "./schemas"

/** `GET /catalog/categories`: the two-level tree, sorted by name. */
export function getCategories(): Promise<CategoryNode[]> {
  return api.get("/catalog/categories", z.array(categoryNodeSchema))
}

export function getCategoriesQueryOptions() {
  return queryOptions({ queryKey: ["categories"], queryFn: getCategories })
}

/** @example const { data: tree } = useCategories() */
export function useCategories() {
  return useQuery(getCategoriesQueryOptions())
}

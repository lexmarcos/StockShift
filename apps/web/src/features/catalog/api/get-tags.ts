import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Tag } from "@/types/api"

import { tagSchema } from "./schemas"

/** `GET /catalog/tags`: the company's características. */
export function getTags(): Promise<Tag[]> {
  return api.get("/catalog/tags", z.array(tagSchema))
}

export function getTagsQueryOptions() {
  return queryOptions({ queryKey: ["tags"], queryFn: getTags })
}

/** @example const { data: tags } = useTags() */
export function useTags() {
  return useQuery(getTagsQueryOptions())
}

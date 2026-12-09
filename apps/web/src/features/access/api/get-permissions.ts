import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"

/** `GET /permissions`: the permission catalog (`roles.manage` only). */
export function getPermissions(): Promise<string[]> {
  return api.get("/permissions", z.array(z.string()))
}

export function getPermissionsQueryOptions() {
  return queryOptions({
    queryKey: ["permissions"],
    queryFn: getPermissions,
    // A catalog: it only changes with a new API version.
    staleTime: Infinity,
  })
}

/** @example const { data: codes } = usePermissions() */
export function usePermissions() {
  return useQuery(getPermissionsQueryOptions())
}

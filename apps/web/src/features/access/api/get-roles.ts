import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { RoleView } from "@/types/api"

export const roleViewSchema: z.ZodType<RoleView> = z.object({
  id: z.string(),
  name: z.string(),
  permissions: z.array(z.string()),
  system_key: z
    .enum(["owner", "manager", "stock_operator", "seller"])
    .nullable()
    .optional(),
  user_count: z.number(),
})

/** `GET /roles`: the company's roles (`users.manage` or `roles.manage`). */
export function getRoles(): Promise<RoleView[]> {
  return api.get("/roles", z.array(roleViewSchema))
}

export function getRolesQueryOptions() {
  return queryOptions({ queryKey: ["roles"], queryFn: getRoles })
}

/** @example const { data: roles } = useRoles() */
export function useRoles() {
  return useQuery(getRolesQueryOptions())
}

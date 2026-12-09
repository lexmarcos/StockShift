import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { RoleRef, UserView } from "@/types/api"

export const roleRefSchema: z.ZodType<RoleRef> = z.object({
  id: z.string(),
  name: z.string(),
  system_key: z
    .enum(["owner", "manager", "stock_operator", "seller"])
    .nullable()
    .optional(),
})

export const userViewSchema: z.ZodType<UserView> = z.object({
  id: z.string(),
  email: z.string(),
  display_name: z.string(),
  status: z.enum(["active", "disabled"]),
  must_change_password: z.boolean(),
  created_at: z.string(),
  roles: z.array(roleRefSchema),
})

/** `GET /users`: every user of the company (`users.manage`). */
export function getUsers(): Promise<UserView[]> {
  return api.get("/users", z.array(userViewSchema))
}

export function getUsersQueryOptions() {
  return queryOptions({ queryKey: ["users"], queryFn: getUsers })
}

/** @example const { data: users } = useUsers() */
export function useUsers() {
  return useQuery(getUsersQueryOptions())
}

import type { QueryClient, QueryKey } from "@tanstack/react-query"

import { getMeQueryOptions } from "@/lib/auth"

import { getRolesQueryOptions } from "./get-roles"
import { getUsersQueryOptions } from "./get-users"

/**
 * Refetches what a user or role change can touch: the user list (roles
 * shown on each), the role list (`user_count`) and, for role edits, the
 * logged-in user's own permissions (which feed the navigation).
 *
 * @example await invalidateAccess(queryClient, { me: true })
 */
export function invalidateAccess(
  queryClient: QueryClient,
  { me = false }: { me?: boolean } = {}
): Promise<unknown> {
  const keys: QueryKey[] = [
    getUsersQueryOptions().queryKey,
    getRolesQueryOptions().queryKey,
  ]
  if (me) keys.push(getMeQueryOptions().queryKey)
  return Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
  )
}

import { QueryClient, type DefaultOptions } from "@tanstack/react-query"

import { ApiError } from "@/lib/api-client"

const MAX_RETRIES = 2

/**
 * Retries only what can heal by itself (network blips, 5xx). A 4xx answer
 * won't change on retry, so it surfaces at once.
 *
 * @example shouldRetry(0, new ApiError(401, "…", null)) // false
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false
  return failureCount < MAX_RETRIES
}

/**
 * One client per app (and per test). Tests pass `{ queries: { retry: false } }`.
 *
 * @example const queryClient = createQueryClient()
 */
export function createQueryClient(overrides: DefaultOptions = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, ...overrides.queries },
      mutations: { retry: false, ...overrides.mutations },
    },
  })
}

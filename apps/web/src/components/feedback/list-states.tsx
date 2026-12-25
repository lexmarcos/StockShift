import { useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { NoAccess } from "@/components/feedback/no-access"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import { getMeQueryOptions } from "@/lib/auth"

/**
 * Placeholder rows while a list loads, shaped like the real ones.
 *
 * @example if (users.isPending) return <ListSkeleton label="Carregando usuários" />
 */
export function ListSkeleton({ label }: { label: string }) {
  return (
    <output className="flex flex-col overflow-hidden rounded-2xl border">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex flex-col gap-2 border-b px-4 py-4 last:border-b-0"
        >
          <Skeleton className="h-5 w-40 motion-reduce:animate-none" />
          <Skeleton className="h-4 w-56 motion-reduce:animate-none" />
        </div>
      ))}
    </output>
  )
}

/**
 * A list that couldn't load: what happened, and a retry.
 *
 * @example <ListError message={apiErrorMessage(error)} onRetry={refetch} />
 */
export function ListError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-4">
      <ErrorAlert message={message} />
      <Button variant="outline" size="lg" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  )
}

/**
 * Whether the API refused with a 403: the permission was taken away while
 * the page was open. Reloads the user, so the navigation and the route
 * guard follow.
 *
 * @example const forbidden = useReloadUserWhenForbidden(query.error)
 */
export function useReloadUserWhenForbidden(error: unknown): boolean {
  const queryClient = useQueryClient()
  const forbidden = error instanceof ApiError && error.status === 403
  useEffect(() => {
    if (forbidden)
      void queryClient.invalidateQueries({
        queryKey: getMeQueryOptions().queryKey,
      })
  }, [forbidden, queryClient])
  return forbidden
}

/**
 * A list that couldn't load. A 403 means the permission was taken away
 * while the page was open: reload the user (the navigation and route guard
 * follow) and say there's no access; anything else gets a retry, worded by
 * the feature's own mapper when it passes `describe`.
 *
 * @example if (users.isError) return <ListFailure error={users.error} onRetry={refetch} describe={accessErrorMessage} />
 */
export function ListFailure({
  error,
  onRetry,
  describe = apiErrorMessage,
}: {
  error: unknown
  onRetry: () => void
  describe?: (error: unknown) => string
}) {
  const forbidden = useReloadUserWhenForbidden(error)
  if (forbidden) return <NoAccess />
  return <ListError message={describe(error)} onRetry={onRetry} />
}

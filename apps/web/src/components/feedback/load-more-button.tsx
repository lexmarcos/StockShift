import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/**
 * "Carregar mais" under a paged list, busy while the next page loads.
 *
 * @example {list.hasNextPage && <LoadMoreButton loading={list.isFetchingNextPage} onLoad={() => void list.fetchNextPage()} />}
 */
export function LoadMoreButton(props: {
  loading: boolean
  onLoad: () => void
}) {
  return (
    <Button
      variant="outline"
      size="lg"
      disabled={props.loading}
      aria-busy={props.loading}
      onClick={props.onLoad}
    >
      {props.loading && <Spinner data-icon="inline-start" />}
      {props.loading ? "Carregando" : "Carregar mais"}
    </Button>
  )
}

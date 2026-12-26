import type { UseQueryResult } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { buttonVariants } from "@/components/ui/button"
import { useWayBack, type WayBack } from "@/hooks/use-way-back"
import { ApiError } from "@/lib/api-client"

/**
 * "Não encontrado" for a 404: the API answers it for an id that doesn't
 * exist and for one in a store she can't reach, and the page doesn't tell
 * them apart either.
 */
function NotFound({ back }: { back: WayBack }) {
  const { to, label, onClick } = useWayBack(back)
  return (
    <Page title="Não encontrado" back={back}>
      <div className="flex flex-col items-start gap-4">
        <p className="text-base text-muted-foreground">
          O endereço pode estar errado, ou isto é de uma loja que você não
          acessa.
        </p>
        <Link
          to={to}
          onClick={onClick}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Voltar para {label}
        </Link>
      </div>
    </Page>
  )
}

/**
 * A page that shows one thing from the API: a placeholder while it loads,
 * "Não encontrado" for a 404, a retry for anything else, then `children`.
 *
 * @example <QueryPage query={useUnit(code)} title="Unidade" back={back} describe={inventoryErrorMessage}>{(unit) => <UnitScreen unit={unit} />}</QueryPage>
 */
export function QueryPage<T>(props: {
  query: UseQueryResult<T>
  title: string
  back: WayBack
  /** The feature's pt-BR words for a failure other than 404. */
  describe: (error: unknown) => string
  children: (data: T) => ReactNode
}) {
  const { query } = props
  if (query.isPending)
    return (
      <Page title={props.title} back={props.back}>
        <ListSkeleton label={`Carregando ${props.title.toLowerCase()}`} />
      </Page>
    )
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404)
      return <NotFound back={props.back} />
    return (
      <Page title={props.title} back={props.back}>
        <ListFailure
          error={query.error}
          onRetry={() => void query.refetch()}
          describe={props.describe}
        />
      </Page>
    )
  }
  return props.children(query.data)
}

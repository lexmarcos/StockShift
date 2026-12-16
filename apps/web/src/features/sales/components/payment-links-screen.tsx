import { useId, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"
import type { PaymentLinkSummary } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { usePaymentLinks } from "../api/get-payment-links"
import { linkErrorMessage } from "../utils/describe-payment-link-error"
import {
  linkRowWords,
  linkStage,
  type LinkStage,
} from "../utils/payment-link-words"
import { SaleNoStore } from "./sale-no-store"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }
const SHOWN_PARAM = "mostrar"
const GIVEN_UP = "desistencias"

/** What asks for her first: money without a sale, then an answer, then the rest. */
const SECTIONS: readonly { title: string; stages: readonly LinkStage[] }[] = [
  { title: "Pagos, mas sem venda", stages: ["paid"] },
  { title: "Venceram: confira se foram pagos", stages: ["expired"] },
  { title: "Esperando o pagamento", stages: ["waiting", "no-address"] },
  { title: "Desistências", stages: ["given-up"] },
]

function LinkRow({ link, now }: { link: PaymentLinkSummary; now: number }) {
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.sales.paymentLink.getHref(link.id)}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">{link.description}</span>
          <span className="truncate text-sm text-muted-foreground">
            {link.customer?.name ?? "Sem cliente"}
          </span>
          <span className="text-sm">{linkRowWords(link, now)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-base font-medium tabular-nums">
            {formatBrl(link.total_cents)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {unitCount(link.unit_count)}
          </span>
        </span>
      </Link>
    </li>
  )
}

function Section(props: {
  title: string
  links: PaymentLinkSummary[]
  now: number
}) {
  const id = useId()
  if (props.links.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-medium">
        {props.title}
      </h2>
      <ul
        aria-labelledby={id}
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {props.links.map((link) => (
          <LinkRow key={link.id} link={link} now={props.now} />
        ))}
      </ul>
    </section>
  )
}

function Links(props: { storeId: string; givenUp: boolean }) {
  const links = usePaymentLinks(props)
  const [now] = useState(Date.now)
  if (links.isPending) return <ListSkeleton label="Carregando os links" />
  if (links.isError)
    return (
      <ListFailure
        error={links.error}
        onRetry={() => void links.refetch()}
        describe={linkErrorMessage}
      />
    )
  const items = links.data.pages.flatMap((page) => page.items)
  return (
    <div className="flex flex-col gap-8">
      {items.length === 0 && (
        <p className="text-base text-muted-foreground">
          {props.givenUp
            ? "Nenhuma desistência nesta loja."
            : "Nenhum link pendente: todos viraram venda ou já foram resolvidos."}
        </p>
      )}
      {SECTIONS.map(({ title, stages }) => (
        <Section
          key={title}
          title={title}
          now={now}
          links={items.filter((link) => stages.includes(linkStage(link)))}
        />
      ))}
      {links.hasNextPage && (
        <LoadMoreButton
          loading={links.isFetchingNextPage}
          onLoad={() => void links.fetchNextPage()}
        />
      )}
    </div>
  )
}

/** Which links show, in the URL, so a trip to one and back keeps it. */
function useShownLinks() {
  const [params, setParams] = useSearchParams()
  const show = (givenUp: boolean) =>
    setParams(givenUp ? { [SHOWN_PARAM]: GIVEN_UP } : {}, { replace: true })
  return { givenUp: params.get(SHOWN_PARAM) === GIVEN_UP, show }
}

function ShownLinks(props: {
  givenUp: boolean
  onShow: (givenUp: boolean) => void
}) {
  const choices = [
    { givenUp: false, label: "Pendentes" },
    { givenUp: true, label: "Desistências" },
  ]
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Links mostrados</legend>
      {choices.map(({ givenUp, label }) => (
        <Button
          key={label}
          variant={props.givenUp === givenUp ? "secondary" : "outline"}
          aria-pressed={props.givenUp === givenUp}
          onClick={() => props.onShow(givenUp)}
        >
          {label}
        </Button>
      ))}
    </fieldset>
  )
}

/**
 * "Links de pagamento" of the current store: what still asks for something
 * (paid without a sale first, then expired with no answer, then waiting),
 * or the ones given up, which a customer may still have paid. Sections
 * group what is loaded; each page comes newest first.
 *
 * @example <PaymentLinksScreen />
 */
export function PaymentLinksScreen() {
  const { store } = useCurrentStore()
  const { givenUp, show } = useShownLinks()
  return (
    <Page title="Links de pagamento" back={BACK}>
      {store === null ? (
        <SaleNoStore />
      ) : (
        <>
          <p className="text-base text-muted-foreground">
            {givenUp
              ? `Links da loja ${store.name} de que vocês desistiram. Se o cliente pagou um deles, abra e marque.`
              : `Links da loja ${store.name} que ainda não viraram venda.`}
          </p>
          <ShownLinks givenUp={givenUp} onShow={show} />
          <Links
            key={`${store.id}:${String(givenUp)}`}
            storeId={store.id}
            givenUp={givenUp}
          />
        </>
      )}
    </Page>
  )
}

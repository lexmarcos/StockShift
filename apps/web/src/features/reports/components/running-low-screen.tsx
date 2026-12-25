import { Link } from "react-router"

import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { paths } from "@/config/paths"
import type { RunningLowItem } from "@/types/api"
import { daysBetween } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

import { useRunningLow } from "../api/get-running-low"
import { restockFacts } from "../utils/report-words"
import { ReportPage } from "./report-page"
import {
  EmptyReport,
  ReportNote,
  ReportResult,
  ReportRows,
} from "./report-parts"

function RunningLowRow(props: { item: RunningLowItem; days: number }) {
  const { variant, store } = props.item
  const place = [variant.product.brand?.name, store.name]
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.stock.variant.getHref(variant.id)}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium break-words">
            {variantTitle(variant)}
          </span>
          <span className="text-base tabular-nums">
            {restockFacts(props.item, props.days)}
          </span>
          <span className="text-sm text-muted-foreground">
            {place.filter(Boolean).join(" · ")}
          </span>
        </span>
      </Link>
    </li>
  )
}

function RunningLowContent({ storeId }: { storeId: string | null }) {
  const low = useRunningLow(storeId)
  return (
    <ReportResult query={low} label="Carregando o que está acabando">
      {({ pages }) => {
        const items = pages.flatMap((page) => page.items)
        const [page] = pages
        if (!page || items.length === 0)
          return (
            <EmptyReport title="Nada acabando">
              Quando um produto vender 2 ou mais em 60 dias e sobrar no máximo
              metade disso na loja, ele aparece aqui para você comprar de novo.
            </EmptyReport>
          )
        const days = daysBetween(page.period.from, page.period.to) + 1
        return (
          <div className="flex flex-col gap-3">
            <ReportNote>
              O que vendeu nos últimos {days} dias e tem no máximo metade disso
              na loja. O mais urgente primeiro.
            </ReportNote>
            <ReportRows label="Produtos acabando">
              {items.map((item) => (
                <RunningLowRow
                  key={`${item.variant.id} ${item.store.id}`}
                  item={item}
                  days={days}
                />
              ))}
            </ReportRows>
            {low.hasNextPage && (
              <LoadMoreButton
                loading={low.isFetchingNextPage}
                onLoad={() => void low.fetchNextPage()}
              />
            )}
          </div>
        )
      }}
    </ReportResult>
  )
}

/**
 * "Acabando": what to buy again, in facts: sold lately, left now, on the
 * way, per store. Each opens the product's stock.
 *
 * @example <RunningLowScreen />
 */
export function RunningLowScreen() {
  return (
    <ReportPage title="Acabando">
      {({ storeId }) => <RunningLowContent storeId={storeId} />}
    </ReportPage>
  )
}

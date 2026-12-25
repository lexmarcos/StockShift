import { Link } from "react-router"

import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { ExpiringLot, ExpiryGroup, ExpiryGroupTotal } from "@/types/api"
import { expiryText, formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { variantTitle } from "@/utils/variant-words"

import { useExpiring } from "../api/get-expiring"
import { unitsAtCost } from "../utils/report-words"
import { ReportPage } from "./report-page"
import {
  EmptyReport,
  ReportNote,
  ReportResult,
  ReportRows,
  ReportSection,
} from "./report-parts"

const GROUP_TITLES: Record<ExpiryGroup, string> = {
  expired: "Vencidos",
  within_30_days: "Vencem em até 30 dias",
  within_60_days: "Vencem de 31 a 60 dias",
  within_90_days: "Vencem de 61 a 90 dias",
}

/** "Vence em 12 dias (06/01/2027)": the day too, when the words don't have it. */
function expiryWords(expiresOn: string | null | undefined, today: string) {
  const words = expiryText(expiresOn, today)
  if (words === null || expiresOn == null) return null
  const date = formatDay(expiresOn)
  return words.includes(date) ? words : `${words} (${date})`
}

function reservedWords(count: number): string {
  return count === 1
    ? "1 reservada num link de pagamento"
    : `${count} reservadas em links de pagamento`
}

function LotRow({ item, today }: { item: ExpiringLot; today: string }) {
  const { lot, stock, store, variant } = item
  const place = [lot.code && `Lote ${lot.code}`, store.name]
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
          <span className="text-sm">{expiryWords(lot.expires_on, today)}</span>
          <span className="text-sm text-muted-foreground">
            {place.filter(Boolean).join(" · ")}
          </span>
          {stock.reserved_units > 0 && (
            <span className="text-sm font-medium">
              {reservedWords(stock.reserved_units)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
          <span className="text-base font-medium">{stock.units} un.</span>
          {stock.cost_cents !== null && (
            <span className="text-sm text-muted-foreground">
              custo {formatBrl(stock.cost_cents)}
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}

/** Expired units can't be sold: the way out is the write-off, by label. */
function WriteOffExpired() {
  const canWriteOff = hasPermission(useUser(), PERMISSIONS.stockManage)
  return (
    <div className="flex flex-col items-start gap-3">
      <ReportNote>
        Vencidos não podem ser vendidos. Separe os produtos
        {canWriteOff ? " e leia as etiquetas para dar baixa." : "."}
      </ReportNote>
      {canWriteOff && (
        <Link
          to={paths.stock.writeOff.getHref()}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Dar baixa nos vencidos
        </Link>
      )}
    </div>
  )
}

function ExpirySection(props: {
  group: ExpiryGroupTotal
  items: readonly ExpiringLot[]
  today: string
}) {
  const { group, total } = props.group
  if (total.units === 0) return null
  const title = GROUP_TITLES[group]
  return (
    <ReportSection id={group} title={title} aside={unitsAtCost(total)}>
      {props.items.length > 0 ? (
        <ReportRows label={title}>
          {props.items.map((item) => (
            <LotRow
              key={`${item.lot.id} ${item.store.id}`}
              item={item}
              today={props.today}
            />
          ))}
        </ReportRows>
      ) : (
        <ReportNote>Toque em “Carregar mais” para ver quais são.</ReportNote>
      )}
      {group === "expired" && <WriteOffExpired />}
    </ReportSection>
  )
}

function ExpiringContent({ storeId }: { storeId: string | null }) {
  const expiring = useExpiring(storeId)
  return (
    <ReportResult query={expiring} label="Carregando as validades">
      {({ pages }) => {
        const items = pages.flatMap((page) => page.items)
        const [page] = pages
        if (!page || items.length === 0)
          return (
            <EmptyReport title="Nada vence nos próximos 90 dias">
              O que vencer nesse prazo aparece aqui. Produtos que entraram sem
              validade ficam de fora.
            </EmptyReport>
          )
        return (
          <>
            {page.groups.map((group) => (
              <ExpirySection
                key={group.group}
                group={group}
                items={items.filter((item) => item.group === group.group)}
                today={page.today}
              />
            ))}
            {expiring.hasNextPage && (
              <LoadMoreButton
                loading={expiring.isFetchingNextPage}
                onLoad={() => void expiring.fetchNextPage()}
              />
            )}
          </>
        )
      }}
    </ReportResult>
  )
}

/**
 * "Vencendo": units in stock already expired or within 90 days of it, by
 * how soon, per lot and store; each opens the product's stock, and the
 * expired ones lead to the write-off.
 *
 * @example <ExpiringScreen />
 */
export function ExpiringScreen() {
  return (
    <ReportPage title="Vencendo">
      {({ storeId }) => <ExpiringContent storeId={storeId} />}
    </ReportPage>
  )
}

import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { StockValue, StockWorth, UnitsWorth } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useStockValue } from "../api/get-stock-value"
import { ReportPage } from "./report-page"
import {
  BigFigure,
  EmptyReport,
  FigureList,
  FigureRow,
  RankBar,
  ReportNote,
  ReportResult,
  ReportRows,
  ReportSection,
} from "./report-parts"

function costWords(worth: UnitsWorth): string | null {
  return worth.cost_cents === null
    ? null
    : `custou ${formatBrl(worth.cost_cents)}`
}

/** What isn't counted in the row's value: "mais 2 vencidas e 3 a caminho". */
function besidesWords({ expired, in_transit }: StockWorth): string | null {
  const parts = [
    expired.units > 0 &&
      `${expired.units} ${expired.units === 1 ? "vencida" : "vencidas"}`,
    in_transit.units > 0 && `${in_transit.units} a caminho`,
  ].filter(Boolean)
  return parts.length === 0 ? null : `mais ${parts.join(" e ")}`
}

type NamedWorth = { id: string; name: string; worth: StockWorth }

/** The most valuable first; the products without a brand stay last. */
function brandsByValue({ by_brand }: StockValue): NamedWorth[] {
  const value = (row: NamedWorth) => row.worth.sellable.price_cents
  const named = by_brand.flatMap(({ brand, worth }) =>
    brand ? [{ id: brand.id, name: brand.name, worth }] : []
  )
  const unbranded = by_brand
    .filter(({ brand }) => brand === null)
    .map(({ worth }) => ({ id: "none", name: "Sem marca", worth }))
  return [...named.toSorted((a, b) => value(b) - value(a)), ...unbranded]
}

function WorthRows(props: { label: string; rows: readonly NamedWorth[] }) {
  const longest = Math.max(
    ...props.rows.map(({ worth }) => worth.sellable.price_cents)
  )
  return (
    <ReportRows label={props.label}>
      {props.rows.map(({ id, name, worth }) => (
        <li
          key={id}
          className="flex flex-col gap-1.5 border-b px-4 py-3 last:border-b-0"
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="min-w-0 text-base font-medium break-words">
              {name}
            </span>
            <span className="ml-auto text-base font-medium tabular-nums">
              {formatBrl(worth.sellable.price_cents)}
            </span>
          </span>
          <RankBar value={worth.sellable.price_cents} longest={longest} />
          <span className="text-sm text-muted-foreground tabular-nums">
            {[
              unitCount(worth.sellable.units),
              costWords(worth.sellable),
              besidesWords(worth),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </li>
      ))}
    </ReportRows>
  )
}

function Apart({ total }: { total: StockWorth }) {
  const parts = [
    { label: "Vencidos", worth: total.expired },
    { label: "A caminho da loja", worth: total.in_transit },
  ].filter(({ worth }) => worth.units > 0)
  if (parts.length === 0) return null
  return (
    <ReportSection id="apart" title="Fora desta conta">
      <FigureList>
        {parts.map(({ label, worth }) => (
          <FigureRow
            key={label}
            label={label}
            value={unitCount(worth.units)}
            note={[
              costWords(worth),
              `pelo preço de venda, ${formatBrl(worth.price_cents)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </FigureList>
    </ReportSection>
  )
}

function unpricedWords({ sellable, expired, in_transit }: StockWorth) {
  const units =
    sellable.unpriced_units + expired.unpriced_units + in_transit.unpriced_units
  if (units === 0) return null
  return units === 1
    ? "1 unidade está com preço R$ 0,00 e não soma no preço de venda. Corrija na página do produto."
    : `${units} unidades estão com preço R$ 0,00 e não somam no preço de venda. Corrija na página do produto.`
}

function EmptyStock() {
  const canReceive = hasPermission(useUser(), PERMISSIONS.stockManage)
  return (
    <EmptyReport
      title="Nenhuma unidade em estoque"
      action={
        canReceive && (
          <Link
            to={paths.stock.newEntry.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Dar entrada
          </Link>
        )
      }
    >
      Quando os produtos entrarem no estoque, quanto eles valem aparece aqui.
    </EmptyReport>
  )
}

function ValueFigures({ value }: { value: StockValue }) {
  const { sellable } = value.total
  const unpriced = unpricedWords(value.total)
  if (value.by_store.length === 0) return <EmptyStock />
  return (
    <>
      <div className="flex flex-col gap-3">
        <dl className="flex flex-col gap-6">
          <BigFigure
            label="Pelo preço de venda"
            value={formatBrl(sellable.price_cents)}
            note={`${unitCount(sellable.units)} para vender`}
          />
          {sellable.cost_cents !== null && (
            <BigFigure
              label="Pelo que custou"
              value={formatBrl(sellable.cost_cents)}
            />
          )}
        </dl>
        {unpriced && <ReportNote>{unpriced}</ReportNote>}
      </div>
      <Apart total={value.total} />
      {value.by_store.length > 1 && (
        <ReportSection id="by-store" title="Por loja">
          <WorthRows
            label="Valor por loja"
            rows={value.by_store.map(({ store, worth }) => ({
              ...store,
              worth,
            }))}
          />
        </ReportSection>
      )}
      <ReportSection id="by-brand" title="Por marca">
        <WorthRows label="Valor por marca" rows={brandsByValue(value)} />
      </ReportSection>
    </>
  )
}

function StockValueContent({ storeId }: { storeId: string | null }) {
  const value = useStockValue(storeId)
  return (
    <ReportResult query={value} label="Carregando o valor do estoque">
      {(data) => <ValueFigures value={data} />}
    </ReportResult>
  )
}

/**
 * "Valor do estoque": what is there to sell, at sale price and (with
 * `costs.view`) at cost; expired and incoming units apart; by store and by
 * brand.
 *
 * @example <StockValueScreen />
 */
export function StockValueScreen() {
  return (
    <ReportPage title="Valor do estoque">
      {({ storeId }) => <StockValueContent storeId={storeId} />}
    </ReportPage>
  )
}

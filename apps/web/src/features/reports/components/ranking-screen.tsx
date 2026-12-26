import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { SalesOrder, SoldTotals } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount, variantTitle } from "@/utils/variant-words"

import { useSalesByBrand, type RankingFilters } from "../api/get-sales-by-brand"
import { useSalesByProduct } from "../api/get-sales-by-product"
import { useRankingView } from "../hooks/use-ranking-view"
import type { ReportFilters } from "../hooks/use-report-filters"
import { monthDays, monthTitle } from "../utils/report-month"
import { profitLine } from "../utils/report-words"
import { rankedValue, RankingRow } from "./ranking-row"
import { ReportPage } from "./report-page"
import {
  BigFigure,
  EmptyReport,
  ReportResult,
  ReportRows,
} from "./report-parts"

const ORDER_LABELS: Record<SalesOrder, string> = {
  net: "Valor vendido",
  units: "Unidades",
  profit: "Lucro",
}

type View = ReturnType<typeof useRankingView>

function RankingControls({ view }: { view: View }) {
  const kinds = [
    { value: "brands", label: "Marcas" },
    { value: "products", label: "Produtos" },
  ] as const
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">O que comparar</legend>
        {kinds.map(({ value, label }) => (
          <Button
            key={value}
            variant={view.kind === value ? "secondary" : "outline"}
            aria-pressed={view.kind === value}
            onClick={() => view.showKind(value)}
          >
            {label}
          </Button>
        ))}
      </fieldset>
      <div className="flex flex-col gap-2 sm:max-w-64">
        <Label htmlFor="ranking-order">Do maior para o menor em</Label>
        <ResponsiveSelect
          id="ranking-order"
          placeholder="Escolha"
          options={view.orders.map((value) => ({
            value,
            label: ORDER_LABELS[value],
          }))}
          value={view.order}
          onValueChange={(value) => {
            const next = view.orders.find((order) => order === value)
            if (next) view.orderBy(next)
          }}
        />
      </div>
    </div>
  )
}

function Total({ total }: { total: SoldTotals }) {
  const note = [unitCount(total.units), profitLine(total)]
  return (
    <dl>
      <BigFigure
        label="Total vendido"
        value={formatBrl(total.net_cents)}
        note={note.filter(Boolean).join(" · ")}
      />
    </dl>
  )
}

function NothingSold({ month }: { month: string }) {
  return (
    <EmptyReport title={`Nenhuma venda em ${monthTitle(month)}`}>
      As marcas e os produtos vendidos no mês aparecem aqui, do maior para o
      menor.
    </EmptyReport>
  )
}

type RankingProps = { filters: RankingFilters; month: string }

function BrandRanking({ filters, month }: RankingProps) {
  const brands = useSalesByBrand(filters)
  return (
    <ReportResult query={brands} label="Carregando as marcas">
      {({ total, items }) => {
        const [first] = items
        if (!first) return <NothingSold month={month} />
        return (
          <>
            <Total total={total} />
            <ReportRows label="Marcas mais vendidas">
              {items.map(({ brand, sold }) => (
                <RankingRow
                  key={brand?.id ?? "none"}
                  name={brand?.name ?? "Sem marca"}
                  sold={sold}
                  order={filters.order}
                  longest={rankedValue(first.sold, filters.order)}
                />
              ))}
            </ReportRows>
          </>
        )
      }}
    </ReportResult>
  )
}

function ProductRanking({ filters, month }: RankingProps) {
  const products = useSalesByProduct(filters)
  const state = useComingFrom("Marcas e produtos")
  return (
    <ReportResult query={products} label="Carregando os produtos">
      {({ pages }) => {
        const items = pages.flatMap((page) => page.items)
        const [first] = items
        const [page] = pages
        if (!first || !page) return <NothingSold month={month} />
        return (
          <>
            <Total total={page.total} />
            <div className="flex flex-col gap-3">
              <ReportRows label="Produtos mais vendidos">
                {items.map(({ variant, sold }) => (
                  <RankingRow
                    key={variant.id}
                    name={variantTitle(variant)}
                    detail={variant.product.brand?.name ?? "Sem marca"}
                    sold={sold}
                    order={filters.order}
                    longest={rankedValue(first.sold, filters.order)}
                    to={paths.stock.variant.getHref(variant.id)}
                    state={state}
                  />
                ))}
              </ReportRows>
              {products.hasNextPage && (
                <LoadMoreButton
                  loading={products.isFetchingNextPage}
                  onLoad={() => void products.fetchNextPage()}
                />
              )}
            </div>
          </>
        )
      }}
    </ReportResult>
  )
}

function RankingContent({ filters }: { filters: ReportFilters }) {
  const view = useRankingView()
  const ranking: RankingFilters = {
    period: monthDays(filters.month),
    storeId: filters.storeId,
    order: view.order,
  }
  return (
    <>
      <RankingControls view={view} />
      {view.kind === "brands" ? (
        <BrandRanking filters={ranking} month={filters.month} />
      ) : (
        <ProductRanking filters={ranking} month={filters.month} />
      )}
    </>
  )
}

/**
 * "Marcas e produtos": what sold in the month, by brand or by product,
 * from the most to the least in value, units or (with `costs.view`) profit.
 * A product opens its stock.
 *
 * @example <RankingScreen />
 */
export function RankingScreen() {
  return (
    <ReportPage title="Marcas e produtos" byMonth>
      {(filters) => <RankingContent filters={filters} />}
    </ReportPage>
  )
}

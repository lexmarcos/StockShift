import { WhatsappIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { CopyButton } from "@/components/copy-button"
import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { ROW_LINK_CLASS } from "@/components/row-link"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import type { RunningLow } from "@/types/api"
import { daysBetween } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

import { useWholeRunningLow } from "../api/get-running-low"
import { restockFacts, restockFactsAt } from "../utils/report-words"
import {
  restockByBrand,
  restockText,
  restockWhatsappLink,
  type RestockBrand,
  type RestockProduct,
} from "../utils/restock-list"
import { ReportPage } from "./report-page"
import {
  EmptyReport,
  ReportNote,
  ReportResult,
  ReportRows,
  ReportSection,
} from "./report-parts"

type ProductRowProps = {
  product: RestockProduct
  days: number
  showStores: boolean
}

function ProductRow({ product, days, showStores }: ProductRowProps) {
  const state = useComingFrom("Acabando")
  return (
    <li className="border-b last:border-b-0">
      <Link
        to={paths.stock.variant.getHref(product.variant.id)}
        state={state}
        className={ROW_LINK_CLASS}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium break-words">
            {variantTitle(product.variant)}
          </span>
          {product.stores.map((item) => (
            <span key={item.store.id} className="text-base tabular-nums">
              {showStores
                ? restockFactsAt(item, days)
                : restockFacts(item, days)}
            </span>
          ))}
        </span>
      </Link>
    </li>
  )
}

/** The brand's list out of the app: she orders one brand at a time. */
function ListActions(props: { brand: RestockBrand; showStores: boolean }) {
  const { brand, showStores } = props
  const { opener } = useDeliveryServices()
  return (
    <div className="flex flex-wrap items-start gap-2">
      <CopyButton
        text={restockText(brand, showStores)}
        label="Copiar lista"
        copiedLabel="Lista copiada"
        about={brand.name}
      />
      <Button
        variant="outline"
        size="lg"
        onClick={() => opener.open(restockWhatsappLink(brand, showStores))}
      >
        <HugeiconsIcon
          icon={WhatsappIcon}
          data-icon="inline-start"
          aria-hidden
        />
        Enviar no WhatsApp
        <span className="sr-only">: {brand.name}</span>
      </Button>
    </div>
  )
}

function productCount(count: number): string {
  return count === 1 ? "1 produto" : `${count} produtos`
}

function BrandSection(props: {
  brand: RestockBrand
  days: number
  showStores: boolean
}) {
  const { brand, showStores } = props
  return (
    <ReportSection
      id={`brand-${brand.id ?? "none"}`}
      title={brand.name}
      aside={productCount(brand.products.length)}
    >
      <ReportRows label={`Acabando: ${brand.name}`}>
        {brand.products.map((product) => (
          <ProductRow
            key={product.variant.id}
            product={product}
            days={props.days}
            showStores={showStores}
          />
        ))}
      </ReportRows>
      <ListActions brand={brand} showStores={showStores} />
    </ReportSection>
  )
}

function RunningLowBrands(props: { low: RunningLow; showStores: boolean }) {
  const { items, period } = props.low
  if (items.length === 0)
    return (
      <EmptyReport title="Nada acabando">
        Quando um produto vender 2 ou mais em 60 dias e sobrar no máximo metade
        disso na loja, ele aparece aqui para você comprar de novo.
      </EmptyReport>
    )
  const days = daysBetween(period.from, period.to) + 1
  return (
    <>
      <ReportNote>
        O que vendeu nos últimos {days} dias e tem no máximo metade disso na
        loja, marca por marca. O mais urgente primeiro.
      </ReportNote>
      {restockByBrand(items).map((brand) => (
        <BrandSection
          key={brand.id}
          brand={brand}
          days={days}
          showStores={props.showStores}
        />
      ))}
    </>
  )
}

function RunningLowContent({ storeId }: { storeId: string | null }) {
  const low = useWholeRunningLow(storeId)
  return (
    <ReportResult query={low} label="Carregando o que está acabando">
      {(report) => (
        <RunningLowBrands low={report} showStores={storeId === null} />
      )}
    </ReportResult>
  )
}

/**
 * "Acabando": what to buy again, by brand, in facts: sold lately, left now,
 * on the way, per store. Each product opens its stock; each brand's list is
 * copied or sent as text, to order from. Read whole, not 30 at a time: a
 * list with products missing would be a wrong order.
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

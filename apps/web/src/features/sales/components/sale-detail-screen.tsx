import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Sale } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

import { useSale } from "../api/get-sale"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { paymentWords, signedBrl } from "../utils/sale-words"
import { CancelSaleOverlay } from "./cancel-sale-overlay"
import { SaleFiado } from "./sale-fiado"
import { SaleLineText } from "./sale-line-text"
import { SaleTotals } from "./sale-totals"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }

function Facts({ sale }: { sale: Sale }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
      <dt className="text-muted-foreground">Loja</dt>
      <dd>{sale.store.name}</dd>
      <dt className="text-muted-foreground">Vendido por</dt>
      <dd>{sale.seller.display_name}</dd>
      <dt className="text-muted-foreground">Cliente</dt>
      <dd>
        {sale.customer ? (
          <Link
            to={paths.sales.customer.getHref(sale.customer.id)}
            className="text-link underline-offset-4 hover:underline"
          >
            {sale.customer.name}
          </Link>
        ) : (
          "Sem cliente"
        )}
      </dd>
      {sale.note && (
        <>
          <dt className="text-muted-foreground">Observação</dt>
          <dd>{sale.note}</dd>
        </>
      )}
    </dl>
  )
}

function Lines({ sale }: { sale: Sale }) {
  return (
    <section aria-labelledby="sale-lines" className="flex flex-col gap-3">
      <h2 id="sale-lines" className="text-lg font-medium">
        Itens ({sale.lines.length})
      </h2>
      <ul
        aria-label="Itens vendidos"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {sale.lines.map((line) => (
          <li
            key={line.code}
            className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SaleLineText
                variant={line.variant}
                code={line.code}
                lot={line.lot}
              />
              {line.returned && (
                <span className="text-sm font-medium">Voltou ao estoque</span>
              )}
            </span>
            <span className="shrink-0 text-base tabular-nums">
              {formatBrl(line.unit_price_cents)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Money({ sale }: { sale: Sale }) {
  return (
    <section aria-labelledby="sale-money" className="flex flex-col gap-3">
      <h2 id="sale-money" className="text-lg font-medium">
        Valores
      </h2>
      <SaleTotals
        subtotal={sale.subtotal_cents}
        discount={sale.discount_cents}
      />
      <MoneyList
        label="Pagamento"
        rows={sale.payments.map(paymentWords)}
        empty="Nada a receber: o desconto cobriu a venda toda."
      />
      {/* A cancelled sale made no money: its cost and profit would only
          mislead (the user's decision, 2026-12-10). */}
      {sale.status !== "cancelled" && sale.profit_cents !== null && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-base tabular-nums">
          {sale.cost_cents !== null && (
            <>
              <dt className="text-muted-foreground">Custo</dt>
              <dd className="text-right">{formatBrl(sale.cost_cents)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">
            {sale.profit_cents < 0 ? "Prejuízo" : "Lucro"}
          </dt>
          <dd className="text-right">{signedBrl(sale.profit_cents)}</dd>
        </dl>
      )}
    </section>
  )
}

function MoneyList(props: { label: string; rows: string[]; empty: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-base font-medium">{props.label}</h3>
      {props.rows.length === 0 ? (
        <p className="text-base text-muted-foreground">{props.empty}</p>
      ) : (
        <ul aria-label={props.label} className="flex flex-col gap-1">
          {props.rows.map((row, index) => (
            // The same method and amount can repeat: position tells them apart.
            <li key={`${index}:${row}`} className="text-base tabular-nums">
              {row}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Cancelled({ sale }: { sale: Sale }) {
  const { cancellation } = sale
  if (!cancellation) return null
  return (
    <section
      aria-labelledby="sale-cancelled"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-4"
    >
      <h2 id="sale-cancelled" className="text-lg font-medium">
        Venda cancelada
      </h2>
      <p className="text-base">
        Em {formatMoment(cancellation.at)}, por {cancellation.by.display_name}.
        As unidades voltaram ao estoque.
      </p>
      {cancellation.reason && (
        <p className="text-base">
          <span className="text-muted-foreground">Motivo: </span>
          {cancellation.reason}
        </p>
      )}
      <MoneyList
        label="Devolvido"
        rows={cancellation.refunds.map(paymentWords)}
        empty="Nada foi devolvido: nada tinha sido recebido."
      />
    </section>
  )
}

/** Where the receipt (PDF and WhatsApp text) will go: a later version. */
function ReceiptPlaceholder() {
  return (
    <section aria-labelledby="sale-receipt" className="flex flex-col gap-2">
      <h2 id="sale-receipt" className="text-lg font-medium">
        Recibo
      </h2>
      <p className="rounded-2xl border border-dashed px-4 py-4 text-base text-muted-foreground">
        Em breve: recibo em PDF e mensagem para WhatsApp.
      </p>
    </section>
  )
}

function SaleContent({ sale }: { sale: Sale }) {
  const user = useUser()
  const canSell = hasPermission(user, PERMISSIONS.salesCreate)
  const canCancel =
    hasPermission(user, PERMISSIONS.salesCancel) && sale.status === "completed"
  const { task, key, start, overlay } = useOverlayTask<"cancel">()
  return (
    <Page
      title={`Venda de ${formatBrl(sale.total_cents)}`}
      tabTitle="Venda"
      description={formatMoment(sale.sold_at)}
      back={BACK}
      primaryAction={
        canSell && (
          <Link
            to={paths.sales.newSale.getHref()}
            className={buttonVariants({ size: "lg" })}
          >
            Nova venda
          </Link>
        )
      }
    >
      <Cancelled sale={sale} />
      <Facts sale={sale} />
      <Lines sale={sale} />
      <Money sale={sale} />
      <SaleFiado sale={sale} />
      <ReceiptPlaceholder />
      {canCancel && (
        <Button
          variant="outline"
          size="lg"
          className="self-start"
          onClick={() => start("cancel")}
        >
          Cancelar venda
        </Button>
      )}
      {task && <CancelSaleOverlay key={key} {...overlay} sale={sale} />}
    </Page>
  )
}

/**
 * One sale: when, where, who sold and who bought, the units (with lot and
 * expiry) and their prices, subtotal, discount, total and payments; the
 * profit only when the API sends it (`costs.view`) and the sale stands. A cancelled sale says
 * so first, with the refunds. "Cancelar venda" with `sales.cancel`; "Nova
 * venda" (pinned at the bottom on phones) with `sales.create`.
 *
 * @example <SaleDetailScreen saleId="s-1" />
 */
export function SaleDetailScreen({ saleId }: { saleId: string }) {
  return (
    <QueryPage
      query={useSale(saleId)}
      title="Venda"
      back={BACK}
      describe={salesErrorMessage}
    >
      {(sale) => <SaleContent sale={sale} />}
    </QueryPage>
  )
}

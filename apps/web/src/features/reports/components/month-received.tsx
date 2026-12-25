import type { PaymentMethodView, Received } from "@/types/api"
import { formatBrl, formatSignedBrl } from "@/utils/money"

import {
  BigFigure,
  FigureList,
  FigureRow,
  ReportNote,
  ReportSection,
} from "./report-parts"

/**
 * The money that came in: from the month's sales, from fiado paid in it,
 * less what was given back; then by method (those that moved money). Next
 * to "Vendido" it differs because of fiado, and says so.
 *
 * @example <MonthReceived received={report.current.received} methodLabel={paymentMethodLabel} />
 */
export function MonthReceived(props: {
  received: Received
  methodLabel: (method: PaymentMethodView) => string
}) {
  const { received } = props
  const methods = received.by_method.filter(
    (part) =>
      part.from_sales_cents + part.from_fiado_cents + part.refunded_cents > 0
  )
  return (
    <ReportSection id="received" title="Dinheiro que entrou">
      <dl>
        <BigFigure
          label="Recebido"
          value={formatSignedBrl(received.total_cents)}
        />
      </dl>
      <ReportNote>
        O fiado conta em Vendido no dia da venda, e em Recebido só quando a
        pessoa paga.
      </ReportNote>
      <FigureList>
        <FigureRow
          label="Das vendas"
          value={formatBrl(received.from_sales_cents)}
        />
        <FigureRow
          label="Do fiado"
          value={formatBrl(received.from_fiado_cents)}
        />
        {received.refunded_cents > 0 && (
          <FigureRow
            label="Devolvido"
            value={formatSignedBrl(-received.refunded_cents)}
          />
        )}
      </FigureList>
      {methods.length > 0 && (
        <>
          <h3 className="text-base font-medium">Por forma de pagamento</h3>
          <FigureList>
            {methods.map((part) => (
              <FigureRow
                key={part.method}
                label={props.methodLabel(part.method)}
                value={formatSignedBrl(part.total_cents)}
              />
            ))}
          </FigureList>
        </>
      )}
    </ReportSection>
  )
}

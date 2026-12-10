import { Link } from "react-router"

import { paths } from "@/config/paths"
import type { Sale } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { installmentName } from "../utils/installment-words"
import { InstallmentItem } from "./installment-item"

/**
 * The fiado part of a sale: how much went on fiado, what the customer has
 * paid of it and what is still owed (the API's numbers), each installment
 * with its due date, amount and state in words, and a link to the
 * customer's fiado (where payments are received).
 *
 * @example <SaleFiado sale={sale} />
 */
export function SaleFiado({ sale }: { sale: Sale }) {
  const { fiado, customer } = sale
  if (!fiado) return null
  const count = fiado.installments.length
  return (
    <section aria-labelledby="sale-fiado" className="flex flex-col gap-3">
      <h2 id="sale-fiado" className="text-lg font-medium">
        Fiado
      </h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-base tabular-nums">
        <dt className="text-muted-foreground">No fiado</dt>
        <dd className="text-right">{formatBrl(fiado.amount_cents)}</dd>
        <dt className="text-muted-foreground">Pago</dt>
        <dd className="text-right">{formatBrl(fiado.paid_cents)}</dd>
        {sale.status !== "cancelled" && (
          <>
            <dt className="font-medium">Falta pagar</dt>
            <dd className="text-right font-medium">
              {formatBrl(fiado.open_cents)}
            </dd>
          </>
        )}
      </dl>
      <ul
        aria-label="Parcelas"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {fiado.installments.map((installment) => (
          <InstallmentItem
            key={installment.number}
            title={installmentName(installment.number, count)}
            installment={installment}
          />
        ))}
      </ul>
      {customer && (
        <Link
          to={paths.sales.customer.getHref(customer.id)}
          className="self-start text-base text-link underline-offset-4 hover:underline"
        >
          Ver fiado de {customer.name}
        </Link>
      )}
    </section>
  )
}

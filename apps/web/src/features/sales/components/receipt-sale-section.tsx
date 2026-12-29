import { useUser } from "@/lib/auth"
import type { CustomerRef, Sale } from "@/types/api"

import { useCustomer } from "../api/get-customer"
import { useReceiptLogo } from "../hooks/use-receipt-logo"
import { saleReference } from "../utils/receipt-model"
import { saleReceipt } from "../utils/receipt-sale"
import { ReceiptActions } from "./receipt-actions"

/**
 * The sale page's "Recibo": PDF, WhatsApp and text for a completed sale.
 * A cancelled sale gets none: the customer has nothing to prove with it,
 * its installments are void, and a paper listing items and a total reads
 * as a purchase however it is marked.
 *
 * @example <SaleReceiptSection sale={sale} />
 */
export function SaleReceiptSection({ sale }: { sale: Sale }) {
  return (
    <section aria-labelledby="sale-receipt" className="flex flex-col gap-3">
      <h2 id="sale-receipt" className="text-lg font-medium">
        Recibo
      </h2>
      {sale.status === "cancelled" ? (
        <p className="text-base text-muted-foreground">
          Venda cancelada: não tem recibo.
        </p>
      ) : (
        <>
          <p className="text-base text-muted-foreground">
            Recibo da venda nº {saleReference(sale.id)}, para imprimir ou mandar
            ao cliente.
          </p>
          {sale.customer ? (
            <CustomerReceipt sale={sale} customer={sale.customer} />
          ) : (
            <SaleReceiptActions sale={sale} phone={null} />
          )}
        </>
      )}
    </section>
  )
}

/** The sale names its customer without the phone: WhatsApp needs it. */
function CustomerReceipt(props: { sale: Sale; customer: CustomerRef }) {
  const customer = useCustomer(props.customer.id)
  return (
    <SaleReceiptActions
      sale={props.sale}
      phone={customer.data?.phone ?? null}
      phonePending={customer.isPending}
    />
  )
}

function SaleReceiptActions(props: {
  sale: Sale
  phone: string | null
  phonePending?: boolean
}) {
  const user = useUser()
  const loadLogo = useReceiptLogo()
  return (
    <ReceiptActions
      receipt={saleReceipt(props.sale, user.company_name)}
      phone={props.phone}
      phonePending={props.phonePending}
      loadLogo={loadLogo}
    />
  )
}

import { Button } from "@/components/ui/button"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { CustomerRef } from "@/types/api"

import { CustomerPickerOverlay } from "./customer-picker-overlay"

/**
 * "Cliente" of the sale (optional): who it is, or "Sem cliente", with
 * "Escolher cliente" / "Trocar" (search or register, in an overlay) and
 * "Tirar cliente".
 *
 * @example <SaleCustomer customer={draft.customer} onChange={(customer) => change((d) => ({ ...d, customer }))} />
 */
export function SaleCustomer(props: {
  customer: CustomerRef | null
  locked?: boolean
  onChange: (customer: CustomerRef | null) => void
}) {
  const { task, key, start, overlay } = useOverlayTask<"pick">()
  const { customer } = props
  return (
    <section aria-labelledby="sale-customer" className="flex flex-col gap-3">
      <h2 id="sale-customer" className="text-lg font-medium">
        Cliente
      </h2>
      <p className="text-base">
        {customer ? (
          customer.name
        ) : (
          <span className="text-muted-foreground">Sem cliente</span>
        )}
      </p>
      {!props.locked && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="lg" onClick={() => start("pick")}>
            {customer ? "Trocar cliente" : "Escolher cliente"}
          </Button>
          {customer && (
            <Button
              variant="ghost"
              size="lg"
              onClick={() => props.onChange(null)}
            >
              Tirar cliente
            </Button>
          )}
        </div>
      )}
      {task && (
        <CustomerPickerOverlay key={key} {...overlay} onPick={props.onChange} />
      )}
    </section>
  )
}

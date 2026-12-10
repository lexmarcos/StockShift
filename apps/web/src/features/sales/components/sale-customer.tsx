import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { CustomerRef } from "@/types/api"

import { CustomerPickerOverlay } from "./customer-picker-overlay"

/**
 * The sale's customer picker (search or register, in an overlay): one per
 * screen, opened from "Cliente" and from a fiado row without a customer.
 * Render `overlay` once.
 *
 * @example const picker = useCustomerPicker((customer) => change((d) => ({ ...d, customer })))
 */
export function useCustomerPicker(onPick: (customer: CustomerRef) => void): {
  choose: () => void
  overlay: ReactNode
} {
  const { task, key, start, overlay } = useOverlayTask<"pick">()
  return {
    choose: () => start("pick"),
    overlay: task && (
      <CustomerPickerOverlay key={key} {...overlay} onPick={onPick} />
    ),
  }
}

/**
 * "Cliente" of the sale (optional, but fiado needs one): who it is, or
 * "Sem cliente", with "Escolher cliente" / "Trocar" (`onChoose` opens the
 * picker) and "Tirar cliente".
 *
 * @example <SaleCustomer customer={draft.customer} onChoose={picker.choose} onChange={(customer) => change((d) => ({ ...d, customer }))} />
 */
export function SaleCustomer(props: {
  customer: CustomerRef | null
  locked?: boolean
  onChoose: () => void
  onChange: (customer: CustomerRef | null) => void
}) {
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
          <Button variant="outline" size="lg" onClick={props.onChoose}>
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
    </section>
  )
}

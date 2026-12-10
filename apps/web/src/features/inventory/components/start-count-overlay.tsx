import { useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import type { Store } from "@/types/api"

import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { StorePicker } from "./store-picker"

/**
 * "Contar estoque" with two or more stores: which store she is counting.
 * The count opens on its own page (or the one already open there).
 *
 * @example <StartCountOverlay {...overlay} stores={stores} initial={choice} counting={counting} />
 */
export function StartCountOverlay({
  stores,
  initial,
  counting,
  ...overlay
}: OverlayTaskProps & {
  stores: readonly Store[]
  initial: string | null
  counting: {
    start: (storeId: string) => void
    pending: boolean
    error: unknown
  }
}) {
  const [storeId, setStoreId] = useState<string | null>(initial)
  const [tried, setTried] = useState(false)
  const begin = () => {
    setTried(true)
    if (storeId) counting.start(storeId)
  }
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Contar estoque"
      description="Leia a etiqueta de cada unidade que está na loja. No fim, o StockShift mostra o que falta e o que sobra."
      footer={
        <>
          <PendingButton
            pending={counting.pending}
            label="Começar contagem"
            pendingLabel="Abrindo contagem"
            onClick={begin}
          />
          <Button
            variant="outline"
            size="lg"
            onClick={() => overlay.onOpenChange(false)}
          >
            Cancelar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {counting.error !== null && (
          <ErrorAlert message={inventoryErrorMessage(counting.error)} />
        )}
        {tried && storeId === null && (
          <ErrorAlert message="Escolha a loja que você vai contar." />
        )}
        <StorePicker
          stores={stores}
          value={storeId}
          label="Loja que vai contar"
          onChange={setStoreId}
        />
      </div>
    </ResponsiveOverlay>
  )
}

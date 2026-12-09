import { useRef } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"

import { unitCount } from "../utils/variant-words"

/**
 * "Descartar entrada": the typed lines can't come back, so it asks, with
 * focus on "Cancelar". Nothing was recorded in stock yet.
 *
 * @example <DiscardEntryOverlay {...overlay} units={12} onDiscard={finish} />
 */
export function DiscardEntryOverlay({
  units,
  onDiscard,
  ...overlay
}: OverlayTaskProps & { units: number; onDiscard: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const close = () => overlay.onOpenChange(false)
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title="Descartar esta entrada?"
      description={`Os itens digitados (${unitCount(units)}) saem da lista. Nada foi registrado no estoque.`}
      footer={
        <>
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              onDiscard()
              close()
            }}
          >
            Descartar entrada
          </Button>
          <Button ref={cancelRef} variant="outline" size="lg" onClick={close}>
            Cancelar
          </Button>
        </>
      }
    >
      {null}
    </ResponsiveOverlay>
  )
}

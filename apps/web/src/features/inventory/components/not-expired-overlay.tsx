import { useRef } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { unitCount } from "@/utils/variant-words"

/**
 * Asks before units that haven't expired leave as "Vencido": a write-off
 * can't be undone, and a good product read by mistake looks like the
 * others in the list. Focus starts on "Cancelar".
 *
 * @example <NotExpiredOverlay {...overlay} count={1} onConfirm={send} />
 */
export function NotExpiredOverlay({
  count,
  onConfirm,
  ...overlay
}: OverlayTaskProps & { count: number; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const one = count === 1
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title={`${unitCount(count)} ${one ? "não venceu" : "não venceram"}`}
      description={`${one ? "Ela está marcada" : "Elas estão marcadas"} na lista. Se continuar, ${one ? "sai" : "saem"} do estoque como ${one ? "vencida" : "vencidas"}, e a baixa não pode ser desfeita.`}
      footer={
        <>
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              overlay.onOpenChange(false)
              onConfirm()
            }}
          >
            Dar baixa mesmo assim
          </Button>
          <Button
            ref={cancelRef}
            variant="outline"
            size="lg"
            onClick={() => overlay.onOpenChange(false)}
          >
            Cancelar
          </Button>
        </>
      }
    >
      {null}
    </ResponsiveOverlay>
  )
}

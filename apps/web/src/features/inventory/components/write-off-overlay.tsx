import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { outcomeUnknown } from "@/lib/api-error-message"
import { useShowToast } from "@/lib/toasts"

import { useWriteOff } from "../hooks/use-write-off"
import {
  inventoryErrorMessage,
  UNCERTAIN_WRITE_OFF,
} from "../utils/describe-inventory-error"
import { WriteOffFields } from "./write-off-fields"

/**
 * "Dar baixa" on one unit: reason (and note for "Outro"), then the unit
 * leaves the stock. The overlay itself is the confirmation: she chose the
 * reason and pressed the destructive button.
 *
 * @example <WriteOffOverlay {...overlay} storeId={unit.store.id} code={unit.code} subject="Kaiak · 100 ml" />
 */
export function WriteOffOverlay({
  storeId,
  code,
  subject,
  ...overlay
}: OverlayTaskProps & { storeId: string; code: string; subject: string }) {
  const notify = useShowToast()
  const writeOff = useWriteOff({
    onDone: () => {
      notify({ tone: "success", title: `Baixa registrada: ${code}` })
      overlay.onOpenChange(false)
    },
  })
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Dar baixa"
      description={`${subject}, etiqueta ${code}. A unidade sai do estoque.`}
      footer={
        <PendingButton
          variant="destructive"
          pending={writeOff.mutation.isPending}
          label="Dar baixa"
          pendingLabel="Dando baixa"
          onClick={() => writeOff.confirm(storeId, [code])}
        />
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {writeOff.mutation.isError && (
          <ErrorAlert
            message={
              outcomeUnknown(writeOff.mutation.error)
                ? UNCERTAIN_WRITE_OFF
                : inventoryErrorMessage(writeOff.mutation.error)
            }
          />
        )}
        <WriteOffFields
          value={writeOff.choice}
          onChange={writeOff.setChoice}
          errors={writeOff.problems}
        />
      </div>
    </ResponsiveOverlay>
  )
}

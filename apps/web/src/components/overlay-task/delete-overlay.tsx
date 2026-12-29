import { useRef } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"

type DeleteOverlayProps = OverlayTaskProps & {
  title: string
  description: string
  confirmLabel: string
  pendingLabel: string
  pending: boolean
  /** Why it failed (in use, gone…), shown in place. */
  error: string | null
  onConfirm: () => void
}

/**
 * Confirms an irreversible delete with "Cancelar" focused, so Enter never
 * deletes by accident (CLAUDE.md "Confirm only what can't be undone").
 *
 * @example <DeleteOverlay {...overlay} title="Apagar a marca Avon?" confirmLabel="Apagar marca" … />
 */
export function DeleteOverlay({
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending,
  error,
  onConfirm,
  ...overlay
}: DeleteOverlayProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title={title}
      description={description}
      footer={
        <>
          <PendingButton
            variant="destructive"
            pending={pending}
            label={confirmLabel}
            pendingLabel={pendingLabel}
            onClick={onConfirm}
          />
          <Button
            ref={cancelRef}
            size="lg"
            variant="outline"
            onClick={() => overlay.onOpenChange(false)}
          >
            Cancelar
          </Button>
        </>
      }
    >
      {error && (
        <div className="pb-4">
          <ErrorAlert message={error} />
        </div>
      )}
    </ResponsiveOverlay>
  )
}

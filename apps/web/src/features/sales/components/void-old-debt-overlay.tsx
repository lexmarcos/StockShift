import { useId, useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import { useShowToast } from "@/lib/toasts"
import type { OldDebtView } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useVoidOldDebt } from "../api/void-old-debt"
import { alreadyVoided } from "../utils/describe-old-debt-error"
import { salesErrorMessage } from "../utils/describe-sales-error"

/** A void with no answer: retrying is safe (a done one says so). */
const UNCERTAIN_VOID =
  "Não deu para confirmar se a dívida foi anulada. Toque em “Anular dívida” de novo: se ela já foi anulada, não se repete."

/** After a lost answer, a retry the API answers "already voided" counts as done. */
function useVoiding(debt: OldDebtView, close: () => void) {
  const notify = useShowToast()
  const [uncertain, setUncertain] = useState(false)
  const done = () => {
    notify({ tone: "success", title: "Dívida antiga anulada" })
    close()
  }
  const request = useVoidOldDebt({ mutationConfig: { onSuccess: done } })
  const send = (reason: string) =>
    request.mutate(
      {
        customerId: debt.customer_id,
        oldDebtId: debt.id,
        reason: reason.trim() || null,
      },
      {
        onError: (error) => {
          if (uncertain && alreadyVoided(error)) return done()
          setUncertain(outcomeUnknown(error))
        },
      }
    )
  const failure = uncertain
    ? UNCERTAIN_VOID
    : request.error && salesErrorMessage(request.error)
  return { send, pending: request.isPending, failure }
}

/**
 * "Anular dívida antiga": one recorded by mistake stops being owed. It
 * can't be undone, so the focus starts on "Manter dívida".
 *
 * @example <VoidOldDebtOverlay {...overlay} debt={debt} />
 */
export function VoidOldDebtOverlay({
  debt,
  ...overlay
}: OverlayTaskProps & { debt: OldDebtView }) {
  const reasonId = useId()
  const keep = useRef<HTMLButtonElement>(null)
  const [reason, setReason] = useState("")
  const close = () => overlay.onOpenChange(false)
  const voiding = useVoiding(debt, close)
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Anular dívida antiga"
      description={`${formatBrl(debt.amount_cents)} em ${debt.store.name} deixam de ser cobrados. Não dá para desfazer; se precisar, registre outra.`}
      initialFocus={keep}
      footer={
        <>
          <PendingButton
            variant="destructive"
            pending={voiding.pending}
            label="Anular dívida"
            pendingLabel="Anulando"
            onClick={() => voiding.send(reason)}
          />
          <Button ref={keep} variant="outline" size="lg" onClick={close}>
            Manter dívida
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6 pb-4">
        {voiding.failure && <ErrorAlert message={voiding.failure} />}
        <div className="flex flex-col gap-2">
          <Label htmlFor={reasonId}>Motivo (opcional)</Label>
          <Textarea
            id={reasonId}
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </div>
    </ResponsiveOverlay>
  )
}

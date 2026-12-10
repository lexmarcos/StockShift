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
import type { PaymentView, Sale } from "@/types/api"
import { formatAmount, formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useCancelSale } from "../api/cancel-sale"
import {
  alreadyCancelled,
  salesErrorMessage,
} from "../utils/describe-sales-error"
import { DEFAULT_METHOD, isOfferedMethod } from "../utils/payment-methods"
import { REFUND_WORDS, settleRows, type PaymentRow } from "../utils/sale-money"
import { receivedCents } from "../utils/sale-words"
import { PaymentRowsField, type PaymentRowsWords } from "./payment-rows-field"

const REFUND_ROWS_WORDS: PaymentRowsWords = {
  legend: "Devolução",
  split: "Dividir devolução",
  nothing: "Nada foi recebido nesta venda: não há o que devolver.",
}

/** A cancellation with no answer: retrying is safe (a done one says so). */
const UNCERTAIN_CANCEL =
  "Não deu para confirmar se a venda foi cancelada. Toque em “Cancelar venda” de novo: se ela já foi cancelada, não se repete."

/** The refunds start as the payments were made (fiado gave nothing back). */
function refundRows(payments: readonly PaymentView[]): PaymentRow[] {
  const rows = payments.flatMap((payment) =>
    isOfferedMethod(payment.method)
      ? [
          {
            method: payment.method,
            amount: formatAmount(payment.amount_cents),
          },
        ]
      : []
  )
  return rows.length > 0 ? rows : [{ method: DEFAULT_METHOD, amount: "" }]
}

/** What cancelling does, said before she confirms. */
function cancelWords(sale: Sale, received: number): string {
  const count = sale.lines.length
  const units = `${unitCount(count)} ${count === 1 ? "volta" : "voltam"} para o estoque de ${sale.store.name}.`
  if (received === 0) return units
  return `${units} Devolva ${formatBrl(received)}, o que foi recebido.`
}

/**
 * "Cancelar venda": the whole sale. Its units go back to its store's
 * stock, and she says how the money received goes back (by method, adding
 * up to it). Irreversible, so the focus starts on "Manter venda". After a
 * lost answer, a retry the API answers "already cancelled" counts as done.
 *
 * @example <CancelSaleOverlay {...overlay} sale={sale} />
 */
export function CancelSaleOverlay({
  sale,
  ...overlay
}: OverlayTaskProps & { sale: Sale }) {
  const reasonId = useId()
  const keep = useRef<HTMLButtonElement>(null)
  const notify = useShowToast()
  const received = receivedCents(sale.payments)
  const [rows, setRows] = useState(() => refundRows(sale.payments))
  const [reason, setReason] = useState("")
  const [tried, setTried] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const done = () => {
    notify({ tone: "success", title: "Venda cancelada" })
    overlay.onOpenChange(false)
  }
  const cancel = useCancelSale({ mutationConfig: { onSuccess: done } })
  const settled = settleRows(rows, received, REFUND_WORDS)
  const submit = () => {
    setTried(true)
    if (!settled.ok) return
    const request = {
      saleId: sale.id,
      refunds: settled.rows,
      reason: reason.trim() || null,
    }
    cancel.mutate(request, {
      onError: (error) => {
        if (uncertain && alreadyCancelled(error)) return done()
        setUncertain(outcomeUnknown(error))
      },
    })
  }
  const failure = uncertain
    ? UNCERTAIN_CANCEL
    : cancel.error && salesErrorMessage(cancel.error)
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Cancelar venda"
      description={cancelWords(sale, received)}
      initialFocus={keep}
      footer={
        <>
          <PendingButton
            variant="destructive"
            pending={cancel.isPending}
            label="Cancelar venda"
            pendingLabel="Cancelando"
            onClick={submit}
          />
          <Button
            ref={keep}
            variant="outline"
            size="lg"
            onClick={() => overlay.onOpenChange(false)}
          >
            Manter venda
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6 pb-4">
        {failure && <ErrorAlert message={failure} />}
        <PaymentRowsField
          words={REFUND_ROWS_WORDS}
          rows={rows}
          targetCents={received}
          problem={tried && !settled.ok ? settled.message : null}
          onChange={setRows}
        />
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

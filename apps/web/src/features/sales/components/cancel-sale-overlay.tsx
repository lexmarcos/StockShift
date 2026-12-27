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
import type { Sale } from "@/types/api"
import { formatAmount, formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useCancelSale } from "../api/cancel-sale"
import {
  alreadyCancelled,
  salesErrorMessage,
} from "../utils/describe-sales-error"
import { DEFAULT_METHOD, isOfferedMethod } from "../utils/payment-methods"
import { changeRow } from "../utils/payment-rows"
import {
  REFUND_WORDS,
  rowCents,
  settleRows,
  type PaymentRow,
} from "../utils/sale-money"
import { infinitePayCents, receivedCents } from "../utils/sale-words"
import { PaymentRowsField, type PaymentRowsWords } from "./payment-rows-field"

const REFUND_ROWS_WORDS: PaymentRowsWords = {
  legend: "Devolução",
  method: "Devolução",
  split: "Dividir devolução",
  nothing: "Nada foi recebido nesta venda: não há o que devolver.",
}

/** A cancellation with no answer: retrying is safe (a done one says so). */
const UNCERTAIN_CANCEL =
  "Não deu para confirmar se a venda foi cancelada. Toque em “Cancelar venda” de novo: se ela já foi cancelada, não se repete."

/**
 * The refunds start as the payments were made. Fiado's part comes back
 * only as far as the customer paid it; the sale doesn't say how she paid
 * (a payment may cover several sales), so it starts on the default method
 * (Pix), joined to that row if there is one.
 */
function refundRows(sale: Sale): PaymentRow[] {
  const rows: PaymentRow[] = sale.payments.flatMap((payment) =>
    isOfferedMethod(payment.method)
      ? [{ method: payment.method, amount: formatAmount(payment.amount_cents) }]
      : []
  )
  const fiadoPaid = sale.fiado?.paid_cents ?? 0
  if (fiadoPaid > 0) return withFiadoPaid(rows, fiadoPaid)
  return rows.length > 0 ? rows : [{ method: DEFAULT_METHOD, amount: "" }]
}

function withFiadoPaid(rows: PaymentRow[], cents: number): PaymentRow[] {
  const at = rows.findIndex((row) => row.method === DEFAULT_METHOD)
  const row = rows[at]
  if (!row)
    return [...rows, { method: DEFAULT_METHOD, amount: formatAmount(cents) }]
  return changeRow(rows, at, { amount: formatAmount(rowCents(row) + cents) })
}

/** What cancelling does, said before she confirms. */
function cancelWords(sale: Sale, received: number): string {
  const count = sale.lines.length
  const units = `${unitCount(count)} ${count === 1 ? "volta" : "voltam"} para o estoque de ${sale.store.name}.`
  const fiado = sale.fiado
    ? " As parcelas do fiado são canceladas: o cliente não deve mais nada desta venda."
    : ""
  if (received === 0) return `${units}${fiado}`
  const fiadoPaid = sale.fiado?.paid_cents ?? 0
  const paidPart =
    fiadoPaid > 0
      ? ` (${formatBrl(fiadoPaid)} dele em parcelas do fiado já pagas)`
      : ""
  return `${units}${fiado} Devolva ${formatBrl(received)}, o que foi recebido${paidPart}.`
}

/** InfinitePay has no way to give money back from here: say where, and what this does. */
function InfinitePayNote({ cents }: { cents: number }) {
  if (cents === 0) return null
  return (
    <p className="rounded-2xl border px-4 py-3 text-base font-medium">
      {formatBrl(cents)} foram cobrados no InfinitePay: devolva pelo app dele. O
      StockShift só anota a devolução.
    </p>
  )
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
  const received = receivedCents(sale.payments, sale.fiado?.paid_cents ?? 0)
  const [rows, setRows] = useState(() => refundRows(sale))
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
        <InfinitePayNote cents={infinitePayCents(sale.payments)} />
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

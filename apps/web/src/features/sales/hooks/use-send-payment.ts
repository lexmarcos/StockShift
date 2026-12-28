import { useIsMutating, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useSending } from "@/hooks/use-sending"
import { ApiError } from "@/lib/api-client"
import { mayBeRecorded } from "@/lib/sent-request"
import { useShowToast, type Notice } from "@/lib/toasts"
import type { Customer, ReceivedPayment } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { sendPayment } from "../api/receive-payment"
import { invalidateSales } from "../api/use-sales-mutation"
import { receiveErrorMessage } from "../utils/describe-sales-error"
import {
  openReceiptState,
  waitingPayment,
  type PaymentRequest,
  type WaitingPayment,
} from "../utils/waiting-payment"

type SentPayment = {
  request: PaymentRequest
  /** An earlier send with this key had no answer. */
  retry: boolean
}

function sendingPayment(customerId: string) {
  return ["customers", "sending-payment", customerId] as const
}

/** Whether a payment of theirs is on its way, sent from any screen. */
export function usePaymentOnItsWay(customerId: string): boolean {
  return useIsMutating({ mutationKey: sendingPayment(customerId) }) > 0
}

/** Said when nobody is on the payment any more; null when something else already spoke. */
function failedElsewhere(
  name: string,
  error: unknown,
  retry: boolean
): Notice | null {
  // "Sua sessão terminou" is said for every screen.
  if (error instanceof ApiError && error.status === 401) return null
  const title = mayBeRecorded(error, retry)
    ? `Não deu para confirmar o pagamento de ${name}. Abra a página da pessoa e toque em “Conferir pagamento”.`
    : `O pagamento de ${name} não foi registrado. ${receiveErrorMessage(error)}`
  return { tone: "warning", title }
}

/**
 * Sends a customer's payment, kept on the device first (`keep`): `send`
 * takes a new request, or null for the one waiting, which goes out again as
 * it was (`onFailed`: a failure is on this screen). Its answer settles it and gives the receipt: `onReceived` while
 * the overlay is open (`open`), else in a toast ("Ver recibo").
 *
 * @example const { send, onItsWay, error, reset } = useSendPayment({ customer, waiting, keep, settle, open, onReceived })
 */
export function useSendPayment(options: {
  customer: Pick<Customer, "id" | "name">
  waiting: WaitingPayment | null
  keep: (payment: WaitingPayment) => void
  settle: (key: string) => void
  open: boolean
  onReceived: (receipt: ReceivedPayment) => void
}) {
  const { customer, waiting, keep, settle, open } = options
  const navigate = useNavigate()
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const deliver = async ({ request, retry }: SentPayment) => {
    const key = request.idempotency_key
    try {
      const receipt = await sendPayment(request, retry)
      settle(key)
      // The receipt says what is still owed: from the account it changed.
      await invalidateSales(queryClient)
      return receipt
    } catch (error) {
      if (!mayBeRecorded(error, retry)) settle(key)
      void invalidateSales(queryClient)
      throw error
    }
  }
  const { send, ...sending } = useSending({
    mutationKey: sendingPayment(customer.id),
    deliver,
    onAnswer: (receipt, _, onScreen) => {
      if (onScreen && open) {
        options.onReceived(receipt)
        return
      }
      const onAction = () =>
        void navigate(paths.sales.customer.getHref(customer.id), {
          state: openReceiptState(receipt.id),
        })
      notify({
        tone: "success",
        title: `Pagamento de ${customer.name} registrado: ${formatBrl(receipt.amount_cents)}`,
        action: { label: "Ver recibo", onAction },
      })
    },
    onFailure: (error, { retry }, onScreen) => {
      const notice =
        onScreen && open ? null : failedElsewhere(customer.name, error, retry)
      if (notice) notify(notice)
    },
  })
  return {
    ...sending,
    send: (request: PaymentRequest | null, onFailed: () => void) => {
      const sent = waiting ?? request
      if (sent === null) return
      send(() => {
        keep(waitingPayment(sent))
        return { request: sent, retry: waiting !== null }
      }, onFailed)
    },
  }
}

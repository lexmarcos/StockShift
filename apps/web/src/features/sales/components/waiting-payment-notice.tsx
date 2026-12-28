import { Button } from "@/components/ui/button"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { usePaymentOnItsWay } from "../hooks/use-send-payment"
import { cardWords } from "../utils/payment-methods"
import type { WaitingPayment } from "../utils/waiting-payment"

/**
 * A payment of this customer was sent and nobody heard the answer (she left
 * the screen, the app closed): says so on their page, before anyone types
 * it again. `onCheck` opens it, to send the same one again.
 *
 * @example <WaitingPaymentNotice payment={waiting} onCheck={receiving.start} />
 */
export function WaitingPaymentNotice(props: {
  payment: WaitingPayment
  onCheck: () => void
}) {
  const { payment } = props
  const onItsWay = usePaymentOnItsWay(payment.customerId)
  const what = `${formatBrl(payment.amount_cents)} em ${cardWords(payment.method, payment.card_installments)}, de ${formatDay(payment.received_on)}`
  return (
    <section
      aria-label="Pagamento sem confirmação"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3"
    >
      <div className="flex flex-col gap-2 text-base">
        <p className="font-medium">
          {onItsWay
            ? `Registrando o pagamento: ${what}.`
            : `Um pagamento ficou sem confirmação: ${what}.`}
        </p>
        {!onItsWay && (
          <p>
            Ele pode já ter sido registrado. Confira antes de receber de novo.
          </p>
        )}
      </div>
      {!onItsWay && (
        <Button size="lg" className="self-start" onClick={props.onCheck}>
          Conferir pagamento
        </Button>
      )}
    </section>
  )
}

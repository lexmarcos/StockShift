import { useRef } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"

type Props = OverlayTaskProps & {
  amountCents: number
  failure: string | null
  pending: boolean
  /** What the main button does now; null when there is nothing to send. */
  action: "create" | "retry" | null
  onSend: () => void
}

/**
 * "Cobrar por link", before the link exists: what the customer can do with
 * it, what happens to the items, and that it can't be taken back. What went
 * wrong shows here too, with the same button to try again.
 *
 * @example <PaymentLinkOfferOverlay {...overlay} amountCents={6990} action="create" failure={null} pending={false} onSend={send} />
 */
export function PaymentLinkOfferOverlay(props: Props) {
  const back = useRef<HTMLButtonElement>(null)
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title={`Cobrar ${formatBrl(props.amountCents)} por link?`}
      description="O cliente abre o link e paga a venda toda por Pix ou cartão em até 12x."
      initialFocus={back}
      footer={
        <>
          {props.action && (
            <PendingButton
              pending={props.pending}
              label={props.action === "retry" ? "Tentar de novo" : "Gerar link"}
              pendingLabel="Gerando link"
              onClick={props.onSend}
            />
          )}
          <Button
            ref={back}
            variant="outline"
            size="lg"
            onClick={() => props.onOpenChange(false)}
          >
            Voltar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {props.failure && <ErrorAlert message={props.failure} />}
        <p className="text-base">
          Os itens ficam reservados para este link por 24 horas: até lá, não dá
          para vender nem transferir.
        </p>
        <p className="text-base">
          O InfinitePay não cancela links. Mesmo que você desista, o cliente
          ainda consegue pagar até o prazo.
        </p>
      </div>
    </ResponsiveOverlay>
  )
}

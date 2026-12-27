import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"

import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"

import type { SaleCharges } from "../hooks/use-sale-charges"
import type { SaleDraft } from "../utils/sale-draft"
import { SaleSummary } from "./sale-summary"

type Props = {
  draft: SaleDraft
  charges: SaleCharges
  /** Sent with no answer: only the same request may go again. */
  locked: boolean
  pending: boolean
  pendingLabel: string
  onScan: () => void
  /** From the total and how it is paid to the payment section. */
  onOpenPayment: () => void
  /** The main button: charges the card that waits, or finishes the sale. */
  onGoOn: () => void
}

function mainLabel({ locked, charges }: Props): string {
  if (locked) return "Tentar de novo"
  if (!charges.next) return "Finalizar venda"
  const { amountCents } = charges.next
  // No amount typed yet: the tap says so.
  return amountCents > 0 ? `Cobrar ${formatBrl(amountCents)}` : "Cobrar cartão"
}

/**
 * The bottom of "Nova venda": the total and how it is paid, always, then
 * what she can do now, one main button at a time: answer a charge, charge
 * the next card (where InfinitePay's app is), or finish the sale.
 *
 * @example <SaleActions draft={draft} onOpenPayment={goToPayment} charges={charges} locked={false} pending={false} pendingLabel="Finalizando" onScan={scan} onGoOn={send} />
 */
export function SaleActions(props: Props) {
  const summary = useId()
  return (
    // A line from edge to edge: the total would read as one more row of the
    // page. The summary's height is touch room, so the bar gives its padding.
    <div className="flex flex-col max-lg:-mx-4 max-lg:-mt-4 max-lg:-mb-1 max-lg:border-t max-lg:bg-background max-lg:px-4 max-lg:pt-1 md:max-lg:-mx-8 md:max-lg:px-8">
      <SaleSummary
        id={summary}
        draft={props.draft}
        onOpen={props.onOpenPayment}
      />
      <Buttons {...props} summary={summary} />
    </div>
  )
}

function Buttons(props: Props & { summary: string }) {
  const { unanswered } = props.charges
  if (unanswered)
    return (
      <Button
        size="lg"
        aria-describedby={props.summary}
        onClick={unanswered.onAnswer}
      >
        {unanswered.opened ? "Responder cobrança" : "Continuar cobrança"}
      </Button>
    )
  return (
    <div className="grid grid-cols-2 gap-2">
      {!props.locked && (
        <Button variant="outline" size="lg" onClick={props.onScan}>
          <HugeiconsIcon
            icon={QrCodeIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Ler etiquetas
        </Button>
      )}
      <div className={props.locked ? "col-span-2 grid" : "grid"}>
        <PendingButton
          pending={props.pending}
          label={mainLabel(props)}
          pendingLabel={props.pendingLabel}
          describedBy={props.summary}
          onClick={props.onGoOn}
        />
      </div>
    </div>
  )
}

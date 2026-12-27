import type { ReactNode, Ref } from "react"

import { formatBrl } from "@/utils/money"

import type { SaleCharges } from "../hooks/use-sale-charges"
import type { ChangeSaleDraft } from "../hooks/use-sale-draft"
import type { LinkOffer, SaleLink } from "../hooks/use-sale-payment-link"
import { chargeGap } from "../utils/charge-gap"
import type { SaleDraft } from "../utils/sale-draft"
import { ChargeGapNotice } from "./charge-gap-notice"
import { DiscountField } from "./discount-field"
import type { FiadoContext } from "./fiado-terms-field"
import { PaymentRowsField, type PaymentRowsWords } from "./payment-rows-field"
import { ReasonedButton } from "./reasoned-button"
import { SaleTotals } from "./sale-totals"

const PAYMENT_ROWS_WORDS: PaymentRowsWords = {
  legend: "Pagamento",
  method: "Forma de pagamento",
  split: "Dividir pagamento",
  nothing: "Nada a receber: o desconto cobre a venda toda.",
}

/** Before the first label, there's nothing to pay, and no discount to blame. */
const EMPTY_SALE_ROWS_WORDS: PaymentRowsWords = {
  ...PAYMENT_ROWS_WORDS,
  nothing: "Nada a receber ainda: leia as etiquetas dos itens.",
}

/** The money as the screen shows it now (the server computes it again). */
export type SaleMoney = {
  subtotal: number
  discountCents: number
  total: number
  discountProblem: string | null
  paymentProblem: string | null
}

/** "Cobrar por link": for the whole sale, whatever the rows say. */
function LinkOfferButton({ offer }: { offer: LinkOffer }) {
  return (
    <ReasonedButton
      problem={offer.problem && `Para cobrar por link: ${offer.problem}`}
      onPress={offer.onAsk}
    >
      Cobrar por link · {formatBrl(offer.amountCents)}
    </ReasonedButton>
  )
}

/**
 * "Pagamento" of a new sale: the discount, the totals and how it is paid
 * (with InfinitePay on card rows, or the whole of it by a payment link),
 * and what to do when the total moved after the card was charged.
 *
 * @example <SalePayment ref={payment} draft={draft} change={change} money={money} locked={false} fiado={fiado} charges={charges} link={link} />
 */
export function SalePayment(props: {
  /** For the summary beside the main button to bring her here. */
  ref: Ref<HTMLElement>
  draft: SaleDraft
  change: ChangeSaleDraft
  money: SaleMoney
  locked: boolean
  fiado: FiadoContext
  charges: SaleCharges
  link: SaleLink
}): ReactNode {
  const { draft, change, money, locked, charges, link } = props
  return (
    <section
      ref={props.ref}
      tabIndex={-1}
      aria-labelledby="sale-money"
      className="flex scroll-mt-[calc(--spacing(4)+env(safe-area-inset-top))] flex-col gap-4 outline-none"
    >
      <h2 id="sale-money" className="text-lg font-medium">
        Pagamento
      </h2>
      <DiscountField
        value={draft.discount}
        problem={money.discountProblem}
        disabled={locked}
        onChange={(discount) => change((d) => ({ ...d, discount }))}
      />
      <SaleTotals subtotal={money.subtotal} discount={money.discountCents} />
      {link.awaiting ? (
        <p className="text-base">A venda toda vai por link de pagamento.</p>
      ) : (
        <PaymentRowsField
          words={
            money.subtotal === 0 ? EMPTY_SALE_ROWS_WORDS : PAYMENT_ROWS_WORDS
          }
          rows={draft.payments}
          targetCents={money.total}
          // The notice below says the same gap, with the ways out.
          problem={chargeGap(draft) ? null : money.paymentProblem}
          disabled={locked}
          fiado={props.fiado}
          charges={charges.rows}
          asksMethod
          asksCardInstallments
          onChange={(payments) => change((d) => ({ ...d, payments }))}
        />
      )}
      {!locked && (
        <ChargeGapNotice
          draft={draft}
          stopped={money.paymentProblem !== null}
          onDiscount={change}
          onRelease={charges.onRecharge}
        />
      )}
      {link.offer && <LinkOfferButton offer={link.offer} />}
    </section>
  )
}

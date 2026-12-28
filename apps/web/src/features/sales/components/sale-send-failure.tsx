import type { ReactNode } from "react"
import { Link } from "react-router"

import { ProblemAlert } from "@/components/feedback/problem-alert"
import { paths } from "@/config/paths"
import { formatBrl } from "@/utils/money"

import type { SaleLink } from "../hooks/use-sale-payment-link"
import { approvedCents } from "../utils/charge-rows"
import { aboutCharge, paidSaleId } from "../utils/describe-charge-error"
import {
  saleUnitConflict,
  salesErrorMessage,
  serverTotal,
} from "../utils/describe-sales-error"
import { earlierSaleId } from "../utils/earlier-sale"
import type { SaleDraft } from "../utils/sale-draft"
import { EarlierSaleNotice } from "./earlier-sale-notice"

/** A sale with no answer: it may have been made; the retry is safe. */
const UNCERTAIN_SALE =
  "Não deu para confirmar se a venda foi registrada. Toque em “Tentar de novo”: se ela já foi registrada, não se repete."

/** The card was charged and stays in the sale: nobody should charge it twice. */
function chargedWords(draft: SaleDraft): string {
  const cents = approvedCents(draft.payments)
  return cents > 0
    ? ` O cartão já foi cobrado (${formatBrl(cents)}): não cobre de novo.`
    : ""
}

/** Why the sale was refused, what to do, and what stands about its card. */
function refusalWords(error: unknown, draft: SaleDraft): string {
  const message = salesErrorMessage(error)
  if (saleUnitConflict(error))
    return `${message} Tire-a da venda e tente de novo.${chargedWords(draft)}`
  // These say what became of the charge, or change what it should be.
  const ownWords = aboutCharge(error) || serverTotal(error) !== null
  return ownWords ? message : message + chargedWords(draft)
}

type Props = {
  draft: SaleDraft
  /** What the last send from this screen ended in. */
  error: unknown
  /** A sale is on its way: nothing to say yet. */
  pending: boolean
  link: SaleLink
  onDismissEarlier: () => void
}

/**
 * What the last send (of the sale, or of its payment link) left to say, at
 * the top of the items: no answer, a refusal, or an earlier sale that had
 * the same key.
 *
 * @example <SaleSendFailure draft={draft} error={submission.error} pending={submission.pending} link={link} onDismissEarlier={forget} />
 */
export function SaleSendFailure(props: Props): ReactNode {
  const { draft, error } = props
  const { earlier } = draft
  const isNews = earlierSaleId(error) !== null
  return (
    <>
      {earlier && (
        <EarlierSaleNotice
          earlier={earlier}
          itemsLeft={draft.lines.length}
          isNews={isNews}
          onDismiss={props.onDismissEarlier}
        />
      )}
      {!isNews && <LastSend {...props} />}
    </>
  )
}

function LastSend({ draft, error, pending, link }: Props): ReactNode {
  if (link.failure) return <ProblemAlert message={link.failure} />
  if (pending || link.pending || link.awaiting) return null
  if (draft.uncertain)
    return <ProblemAlert message={UNCERTAIN_SALE + chargedWords(draft)} />
  if (!error) return null
  const paid = paidSaleId(error)
  return (
    <>
      <ProblemAlert message={refusalWords(error, draft)} />
      {paid && (
        <Link
          to={paths.sales.sale.getHref(paid)}
          className="self-start text-base text-link underline-offset-4 hover:underline"
        >
          Ver a venda que ela pagou
        </Link>
      )}
    </>
  )
}

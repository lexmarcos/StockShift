import { useState } from "react"
import { Link, Navigate, useLocation } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import type { CardCharge } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useUnusedCardCharges } from "../api/get-unused-card-charges"
import { useSavedSaleDraft } from "../hooks/use-sale-draft"
import { draftHolds } from "../utils/charge-draft"
import { approvedCents, unansweredIndex } from "../utils/charge-rows"
import type { SaleDraft } from "../utils/sale-draft"

/**
 * Card money on "Início" that no sale has yet, so it isn't forgotten:
 * - a charge of the sale open on this device: without an answer it takes
 *   her straight to the question when the app just opened (a phone may drop
 *   it while InfinitePay's is on screen, and the installed app always
 *   reopens here); approved, back to the sale to finish it;
 * - charges approved in `storeId` that this device's sale doesn't hold
 *   (answered in another browser, left for another sale): to their list.
 *
 * @example <ChargeReminder userId={user.user_id} storeId={store.id} />
 */
export function ChargeReminder(props: {
  userId: string
  storeId: string | null
}) {
  const justOpened = useLocation().key === "default"
  const draft = useSavedSaleDraft(props.userId)
  const words = draft && draftWords(draft)
  const unanswered = words !== null && words.unanswered
  const [resumes] = useState(justOpened && unanswered)
  if (resumes) return <Navigate to={paths.sales.newSale.getHref()} replace />
  return (
    <>
      {words && (
        <Reminder
          label="Cobrança no InfinitePay"
          text={words.text}
          action={words.unanswered ? "Responder cobrança" : "Continuar venda"}
          to={paths.sales.newSale.getHref()}
        />
      )}
      {props.storeId && <LeftCharges storeId={props.storeId} draft={draft} />}
    </>
  )
}

/** What waits in the sale open here, or null. */
function draftWords(
  draft: SaleDraft
): { text: string; unanswered: boolean } | null {
  if (unansweredIndex(draft.payments) !== -1)
    return {
      text: "Há uma cobrança no InfinitePay sem resposta na venda aberta.",
      unanswered: true,
    }
  const cents = approvedCents(draft.payments)
  if (cents === 0) return null
  const rest = draft.uncertain
    ? "falta confirmar se a venda foi registrada"
    : "a venda ainda não foi finalizada"
  return {
    text: `O cartão já foi cobrado (${formatBrl(cents)}), mas ${rest}.`,
    unanswered: false,
  }
}

function leftWords(charges: readonly CardCharge[], more: boolean): string {
  const total = formatBrl(charges.reduce((sum, c) => sum + c.amount_cents, 0))
  if (more)
    return `Mais de ${charges.length} cartões aprovados ainda não estão em nenhuma venda.`
  return charges.length === 1
    ? `Um cartão aprovado de ${total} ainda não está em nenhuma venda.`
    : `${charges.length} cartões aprovados (${total}) ainda não estão em nenhuma venda.`
}

/**
 * Only approved ones: an unanswered charge of someone else may be going on
 * right now. Nothing until read anew: what was cached before the last sale
 * may still list the charge it used.
 */
function LeftCharges(props: { storeId: string; draft: SaleDraft | null }) {
  const { data, isFetchedAfterMount, hasNextPage } = useUnusedCardCharges(
    props.storeId
  )
  if (!data || !isFetchedAfterMount) return null
  const left = data.pages
    .flatMap((page) => page.items)
    .filter((charge) => charge.status === "approved")
    .filter((charge) => !draftHolds(props.draft, { id: charge.id }))
  if (left.length === 0) return null
  return (
    <Reminder
      label="Cartões sem venda"
      text={leftWords(left, hasNextPage)}
      action="Ver cobranças sem venda"
      quiet
      to={paths.sales.charges.getHref()}
    />
  )
}

function Reminder(props: {
  label: string
  text: string
  action: string
  /** Not about the sale at hand: beside "Nova venda", not over it. */
  quiet?: boolean
  to: string
}) {
  return (
    <section
      aria-label={props.label}
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3"
    >
      <p className="text-base font-medium">{props.text}</p>
      <Link
        to={props.to}
        className={buttonVariants({
          size: "lg",
          variant: props.quiet ? "outline" : "default",
        })}
      >
        {props.action}
      </Link>
    </section>
  )
}

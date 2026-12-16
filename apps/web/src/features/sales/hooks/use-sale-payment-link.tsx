import { useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useShowToast } from "@/lib/toasts"
import type { PaymentLink } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useCreatePaymentLink } from "../api/create-payment-link"
import {
  refreshAvailability,
  usePaymentLinksOffered,
} from "../api/get-payment-link-availability"
import { PaymentLinkOfferOverlay } from "../components/payment-link-offer-overlay"
import { saleTotal } from "../utils/charge-terms"
import {
  linkErrorMessage,
  linksNotConfigured,
} from "../utils/describe-payment-link-error"
import { saleUnitConflict } from "../utils/describe-sales-error"
import {
  afterLinkFailure,
  askingLink,
  awaitsLink,
  linkProblem,
  linkRequest,
} from "../utils/payment-link-draft"
import type { SaleDraft } from "../utils/sale-draft"
import type { ChangeSaleDraft } from "./use-sale-draft"

/** A link request with no answer: the link may exist; the retry is safe. */
const UNCERTAIN_LINK =
  "Não deu para confirmar se o link foi gerado. Toque em “Tentar de novo”: se ele já foi gerado, não se repete."

/** "Cobrar por link" under the payment rows. */
export type LinkOffer = {
  amountCents: number
  /** Why not now, in words, or null. */
  problem: string | null
  onAsk: () => void
}

export type SaleLink = {
  /** Null with nothing read yet, while links are off (or nobody knows), or a send has no answer. */
  offer: LinkOffer | null
  /** A link was asked for with no answer: only `retry` may go out. */
  awaiting: boolean
  pending: boolean
  /** What the last try ended in, for the page. */
  failure: string | null
  retry: () => void
  clearFailure: () => void
  /** Render it once. */
  overlay: ReactNode
}

function failureWords(error: unknown): string {
  const message = linkErrorMessage(error)
  return saleUnitConflict(error)
    ? `${message} Tire-a da venda e tente de novo.`
    : message
}

/**
 * Sends the link request: the draft is locked on the device before it goes
 * out, and only an answer frees it. A store price may have changed since
 * the labels were read, and a link isn't checked against the screen's total
 * like a sale's payments: she hears of a different one before sending it.
 */
function useSendLink(input: {
  draft: SaleDraft
  change: ChangeSaleDraft
  finish: () => void
}) {
  const { draft, change } = input
  const navigate = useNavigate()
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const create = useCreatePaymentLink()
  const done = (link: PaymentLink, expected: number) => {
    input.finish()
    if (link.total_cents !== expected)
      notify({
        tone: "warning",
        title: `O link ficou em ${formatBrl(link.total_cents)}: algum preço mudou desde a leitura.`,
      })
    else if (link.url !== null)
      notify({
        tone: "success",
        title: `Link gerado: ${formatBrl(link.total_cents)}`,
      })
    void navigate(paths.sales.paymentLink.getHref(link.id), { replace: true })
  }
  const send = () => {
    const request = linkRequest(draft)
    if (typeof request === "string" || create.isPending) return
    const retry = awaitsLink(draft)
    const expected = saleTotal(draft)
    change(askingLink)
    create.mutate(request, {
      onSuccess: (link) => done(link, expected),
      onError: (error) => {
        change((d) => afterLinkFailure(d, error, retry))
        if (linksNotConfigured(error)) void refreshAvailability(queryClient)
      },
    })
  }
  return { send, create }
}

/**
 * The payment link's part of "Nova venda": offering it for the whole sale,
 * the confirmation, and the request that may only be repeated as it was
 * while nobody knows whether the link exists (after a reload too, and with
 * the offer gone).
 *
 * @example const link = useSaleLink({ draft, change, finish, onAsking })
 */
export function useSaleLink(input: {
  draft: SaleDraft
  change: ChangeSaleDraft
  finish: () => void
  /** She turned to the link: what the last sale send said is old news. */
  onAsking: () => void
}): SaleLink {
  const { draft } = input
  const offered = usePaymentLinksOffered()
  const asking = useOverlayTask<{ amountCents: number }>()
  const { send, create } = useSendLink(input)
  const awaiting = awaitsLink(draft)
  const problem = linkProblem(draft)
  const amountCents = saleTotal(draft)
  const failure =
    create.isPending || (!awaiting && !create.error)
      ? null
      : awaiting
        ? UNCERTAIN_LINK
        : failureWords(create.error)
  const ask = () => {
    input.onAsking()
    create.reset()
    asking.start({ amountCents })
  }
  const shown = offered && !draft.uncertain && draft.lines.length > 0
  return {
    offer: shown ? { amountCents, problem, onAsk: ask } : null,
    awaiting,
    pending: create.isPending,
    failure,
    retry: send,
    clearFailure: create.reset,
    overlay: asking.task && (
      <PaymentLinkOfferOverlay
        key={asking.key}
        {...asking.overlay}
        amountCents={asking.task.amountCents}
        failure={failure}
        pending={create.isPending}
        action={
          awaiting ? "retry" : offered && problem === null ? "create" : null
        }
        onSend={send}
      />
    ),
  }
}

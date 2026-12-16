import { Link } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import type { PaymentLink } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"
import { variantTitle } from "@/utils/variant-words"

import { usePaymentLink } from "../api/get-payment-link"
import { useLinkActions } from "../hooks/use-payment-link-actions"
import { useLinkDeadline } from "../hooks/use-payment-link-deadline"
import { linkErrorMessage } from "../utils/describe-payment-link-error"
import { linkStateWords } from "../utils/payment-link-state"
import {
  hasMainAction,
  PaymentLinkAnswers,
  PaymentLinkMainAction,
} from "./payment-link-actions"
import { PaymentLinkTaskOverlay } from "./payment-link-task-overlay"
import { SaleTotals } from "./sale-totals"

const BACK = {
  to: paths.sales.paymentLinks.getHref(),
  label: "Links de pagamento",
}

function State({ link, now }: { link: PaymentLink; now: number }) {
  const { user_id: userId } = useUser()
  const words = linkStateWords(link, { userId, now })
  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      <h2 id="link-state" className="text-lg font-medium">
        {words.title}
      </h2>
      {words.lines.map((line) => (
        <p key={line} className="text-base">
          {line}
        </p>
      ))}
    </div>
  )
}

function Facts({ link }: { link: PaymentLink }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
      <dt className="text-muted-foreground">Loja</dt>
      <dd>{link.store.name}</dd>
      <dt className="text-muted-foreground">Cliente</dt>
      <dd>
        {link.customer ? (
          <Link
            to={paths.sales.customer.getHref(link.customer.id)}
            className="text-link underline-offset-4 hover:underline"
          >
            {link.customer.name}
          </Link>
        ) : (
          "Sem cliente"
        )}
      </dd>
      <dt className="text-muted-foreground">Gerado por</dt>
      <dd>{link.created_by.display_name}</dd>
      {link.note && (
        <>
          <dt className="text-muted-foreground">Observação</dt>
          <dd>{link.note}</dd>
        </>
      )}
    </dl>
  )
}

function Lines({ link }: { link: PaymentLink }) {
  return (
    <section aria-labelledby="link-lines" className="flex flex-col gap-3">
      <h2 id="link-lines" className="text-lg font-medium">
        Itens ({link.lines.length})
      </h2>
      <ul
        aria-label="Itens do link"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {link.lines.map((line) => (
          <li
            key={line.code}
            className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base font-medium">
                {variantTitle(line.variant)}
              </span>
              <span className="font-mono text-sm text-muted-foreground tabular-nums">
                {line.code}
              </span>
            </span>
            <span className="shrink-0 text-base tabular-nums">
              {formatBrl(line.unit_price_cents)}
            </span>
          </li>
        ))}
      </ul>
      <SaleTotals
        subtotal={link.subtotal_cents}
        discount={link.discount_cents}
      />
    </section>
  )
}

function LinkContent(props: { link: PaymentLink }) {
  const { link, now } = useLinkDeadline(props.link)
  const actions = useLinkActions(link)
  return (
    <Page
      title={`Link de ${formatBrl(link.total_cents)}`}
      tabTitle="Link de pagamento"
      description={formatMoment(link.created_at)}
      back={BACK}
      primaryAction={
        hasMainAction(link) && (
          <PaymentLinkMainAction link={link} actions={actions} />
        )
      }
    >
      <section
        aria-labelledby="link-state"
        className="flex flex-col gap-4 rounded-2xl border px-4 py-4"
      >
        {actions.notice && <ErrorAlert message={actions.notice} />}
        <State link={link} now={now} />
        <PaymentLinkAnswers link={link} actions={actions} />
      </section>
      <Facts link={link} />
      <Lines link={link} />
      {actions.task && (
        <PaymentLinkTaskOverlay
          key={actions.taskKey}
          link={link}
          task={actions.task}
          actions={actions}
        />
      )}
    </Page>
  )
}

/**
 * One InfinitePay payment link: where it stands first (StockShift never
 * learns by itself that it was paid: she checks InfinitePay's app and says
 * so here), what can be done about it, then whose it is and its items. The
 * main action is pinned at the bottom on phones.
 *
 * @example <PaymentLinkScreen linkId="l-1" />
 */
export function PaymentLinkScreen({ linkId }: { linkId: string }) {
  return (
    <QueryPage
      key={linkId}
      query={usePaymentLink(linkId)}
      title="Link de pagamento"
      back={BACK}
      describe={linkErrorMessage}
    >
      {(link) => <LinkContent link={link} />}
    </QueryPage>
  )
}

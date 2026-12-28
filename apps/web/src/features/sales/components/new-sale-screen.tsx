import { useRef, useState, type ReactNode } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ProblemAlert } from "@/components/feedback/problem-alert"
import { Page } from "@/components/layouts/page"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useSaleCharges, type SaleCharges } from "../hooks/use-sale-charges"
import { useSaleDraft, type ChangeSaleDraft } from "../hooks/use-sale-draft"
import { useSaleLink } from "../hooks/use-sale-payment-link"
import { useSaleScans, type RefusedRead } from "../hooks/use-sale-scans"
import { useSubmitSale } from "../hooks/use-submit-sale"
import { businessDay } from "../utils/business-day"
import { approvedCents } from "../utils/charge-rows"
import {
  addSaleLine,
  removeSaleLine,
  saleSubtotal,
  type SaleDraft,
} from "../utils/sale-draft"
import { PAYMENT_WORDS, resolveDiscount, settleRows } from "../utils/sale-money"
import { saleProblem } from "../utils/sale-request"
import { BusinessDayField } from "./business-day-field"
import { ReopenedSaleNotice } from "./reopened-sale-notice"
import { SaleActions } from "./sale-actions"
import { SaleCustomer, useCustomerPicker } from "./sale-customer"
import { SaleLines } from "./sale-lines"
import { SaleNoStore } from "./sale-no-store"
import { SalePayment } from "./sale-payment"
import { SaleSendFailure } from "./sale-send-failure"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }
const TITLE = "Nova venda"

/**
 * The money as the screen shows it now (the server computes it again).
 * `fiadoProblem`: what still stops the sale once the items, discount and
 * payment rows are fine (the fiado row's customer or terms), said at the
 * top after "Finalizar venda" since the row may be off screen.
 */
function useSaleMoney(draft: SaleDraft, tried: boolean, today: string) {
  const subtotal = saleSubtotal(draft)
  const discount = resolveDiscount(draft.discount, subtotal)
  const discountCents = discount.ok ? discount.cents : 0
  const total = subtotal - discountCents
  const payments = settleRows(draft.payments, total, PAYMENT_WORDS)
  const rest = tried && discount.ok && payments.ok && draft.lines.length > 0
  return {
    subtotal,
    discountCents,
    total,
    discountProblem: discount.ok ? null : discount.message,
    paymentProblem: tried && !payments.ok ? payments.message : null,
    fiadoProblem: rest ? saleProblem(draft, today) : null,
  }
}

/**
 * While a charge waits for her answer, the sale can't change under it: says
 * why, with the way back to the charge.
 */
function UnansweredCharge({ charges }: { charges: SaleCharges }) {
  const { unanswered } = charges
  if (!unanswered) return null
  return (
    <section
      aria-label="Cobrança no InfinitePay"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3"
    >
      <p className="text-base font-medium">
        {unanswered.opened
          ? "Diga se a cobrança no InfinitePay aprovou. Até lá, os itens e o pagamento ficam como estão."
          : "Há uma cobrança no InfinitePay começada. Para mudar a venda, termine ou cancele a cobrança."}
      </p>
    </section>
  )
}

/**
 * From the total beside the main button to the payment: to the method still
 * to choose, as "Finalizar venda" would, else to the top of the section.
 */
function goToPayment(section: HTMLElement | null) {
  const unchosen = section?.querySelector<HTMLElement>("[data-unchosen]")
  if (unchosen) return unchosen.focus()
  section?.scrollIntoView({ block: "start" })
  section?.focus({ preventScroll: true })
}

/** Labels read that didn't enter the sale: set those items aside. */
function RefusedReads({ reads }: { reads: readonly RefusedRead[] }) {
  if (reads.length === 0) return null
  return (
    <div className="flex flex-col gap-2 rounded-2xl border px-4 py-3">
      <h3 className="text-base font-medium">Não entraram na venda</h3>
      <ul aria-label="Não entraram na venda" className="flex flex-col gap-1">
        {reads.map((read) => (
          <li key={read.code} className="text-base">
            {read.text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ItemsSection(props: {
  draft: SaleDraft
  change: ChangeSaleDraft
  locked: boolean
  notice: string | null
  refused: readonly RefusedRead[]
  problem: string | null
  sendFailure: ReactNode
}) {
  const { draft, change } = props
  const count = draft.lines.length
  return (
    <section aria-labelledby="sale-items" className="flex flex-col gap-3">
      <h2 id="sale-items" className="text-lg font-medium">
        Itens{count > 0 && ` (${count})`}
      </h2>
      {props.sendFailure}
      {props.problem && <ProblemAlert message={props.problem} />}
      {props.notice && <ErrorAlert message={props.notice} />}
      <RefusedReads reads={props.refused} />
      <SaleLines
        lines={draft.lines}
        onRemove={
          props.locked
            ? undefined
            : (code) => change((d) => removeSaleLine(d, code))
        }
      />
    </section>
  )
}

function SaleForm() {
  const user = useUser()
  const { store, stores } = useCurrentStore()
  const currentStoreId = store?.id ?? null
  const { draft, change, settle, finish } = useSaleDraft(
    user.user_id,
    currentStoreId
  )
  const [scanning, setScanning] = useState(false)
  const [tried, setTried] = useState(false)
  // Each "Finalizar venda" that went nowhere: what stopped it takes the focus.
  const [stops, setStops] = useState(0)
  const content = useFocusFirstProblem(stops)
  const stopped = () => setStops((n) => n + 1)
  const payment = useRef<HTMLElement>(null)
  const submission = useSubmitSale({
    draft,
    change,
    settle,
    currentStoreId,
  })
  // Read each time: the app may stay open past midnight.
  const today = companyToday()
  const soldOn = businessDay(draft.soldOn, today)
  const scans = useSaleScans({
    storeId: draft.storeId,
    codes: draft.lines.map((line) => line.code),
    soldOn: soldOn === today ? undefined : soldOn,
    onSellable: (line) => change((d) => addSaleLine(d, line)),
  })
  const money = useSaleMoney(draft, tried, today)
  const picker = useCustomerPicker((customer) =>
    change((d) => ({ ...d, customer }))
  )
  const clearFailure = submission.reset
  const finishClean = () => {
    finish()
    clearFailure()
    setTried(false)
  }
  const link = useSaleLink({
    draft,
    change,
    finish: finishClean,
    onAsking: () => {
      clearFailure()
      setTried(false)
    },
  })
  const charges = useSaleCharges({
    draft,
    change,
    settle,
    finish: () => {
      finishClean()
      link.clearFailure()
    },
    today,
    tried,
    onCharging: () => {
      clearFailure()
      link.clearFailure()
      setTried(false)
    },
    onMissing: () => {
      setTried(true)
      stopped()
    },
    sale: submission,
  })
  const locked = draft.uncertain || charges.unanswered !== null
  const goOn = () => {
    // The link asked for may hold these units: only it may go out again.
    if (link.awaiting) return link.retry()
    link.clearFailure()
    clearFailure()
    setTried(true)
    if (charges.next) {
      if (!charges.next.onCharge()) stopped()
    } else if (saleProblem(draft, today) === null)
      submission.submit(draft, stopped)
    else stopped()
  }
  const storeName = stores.find((s) => s.id === draft.storeId)?.name
  const count = draft.lines.length
  return (
    <Page
      title={TITLE}
      back={BACK}
      primaryAction={
        <SaleActions
          draft={draft}
          onOpenPayment={() => goToPayment(payment.current)}
          charges={charges}
          locked={draft.uncertain}
          pending={submission.pending || link.pending}
          pendingLabel={link.pending ? "Gerando link" : "Finalizando"}
          onScan={() => setScanning(true)}
          onGoOn={goOn}
        />
      }
    >
      <div ref={content} className="flex flex-col gap-8">
        <UnansweredCharge charges={charges} />
        <ReopenedSaleNotice
          draft={draft}
          locked={locked}
          onDiscard={charges.onDiscard}
        />
        <div className="flex flex-col gap-2">
          {storeName && (
            <p className="text-base">
              <span className="text-muted-foreground">Loja: </span>
              {storeName}
            </p>
          )}
          {!link.awaiting && (
            <BusinessDayField
              label="Data da venda"
              day={draft.soldOn}
              today={today}
              pastWords={(when) =>
                `Esta venda vai ser registrada ${when}, não hoje.`
              }
              disabled={locked}
              onChange={(day) => change((d) => ({ ...d, soldOn: day }))}
            />
          )}
        </div>
        <ItemsSection
          draft={draft}
          change={change}
          locked={locked}
          notice={scans.notice}
          refused={scans.refused}
          problem={
            tried && count === 0
              ? "Leia a etiqueta de cada item vendido."
              : money.fiadoProblem
          }
          sendFailure={
            <SaleSendFailure
              draft={draft}
              error={submission.error}
              pending={submission.pending}
              link={link}
              onDismissEarlier={() =>
                change((d) => ({ ...d, earlier: undefined }))
              }
            />
          }
        />
        <SaleCustomer
          customer={draft.customer}
          locked={locked}
          onChoose={picker.choose}
          onChange={(customer) => change((d) => ({ ...d, customer }))}
        />
        {picker.overlay}
        <SalePayment
          ref={payment}
          draft={draft}
          change={change}
          money={money}
          locked={locked}
          fiado={{
            today: soldOn,
            hasCustomer: draft.customer !== null,
            onChooseCustomer: picker.choose,
          }}
          charges={charges}
          link={link}
        />
        {!locked && (count > 0 || approvedCents(draft.payments) > 0) && (
          <Button
            variant="ghost"
            size="lg"
            className="self-start"
            onClick={charges.onDiscard}
          >
            Descartar venda
          </Button>
        )}
      </div>
      {charges.overlay}
      {link.overlay}
      <BarcodeScanner
        open={scanning}
        title="Ler etiquetas"
        formats={["qr_code"]}
        onClose={() => setScanning(false)}
        onDetected={({ value }) => scans.read(value)}
        feedback={
          <ScanTally last={scans.outcome}>
            {unitCount(count)} · {formatBrl(money.subtotal)}
          </ScanTally>
        }
      />
    </Page>
  )
}

/**
 * "Nova venda", for one hand at the counter: read each item's label (the
 * camera stays open; "Digitar código" too), each sellable unit comes in
 * at the store's price, a refused one is said with the reason; then the
 * customer (optional), a discount on the total (R$ or %), the payment (one
 * method she picks, none comes chosen; "Dividir pagamento" for more; or the
 * whole sale by a payment link, where the API offers it). Pinned at the
 * bottom, always: the total, how it is paid and one main button:
 * "Finalizar venda", or, on phones with a card nobody charged,
 * "Cobrar R$ X", which goes to InfinitePay's app and whose "Sim, aprovou"
 * finishes the sale. The draft and its idempotency key survive a call
 * or a reload; a lost answer locks it to "Tentar de novo" with the same
 * key. "Data: Hoje" can be another day for a sale typed in later. A sale
 * with nothing read happens in the current store (the route
 * remounts the screen when it switches).
 *
 * @example <NewSaleScreen />
 */
export function NewSaleScreen() {
  const { store } = useCurrentStore()
  if (store === null)
    return (
      <Page title={TITLE} back={BACK}>
        <SaleNoStore />
      </Page>
    )
  return <SaleForm />
}

import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState, type ReactNode } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { useSaleDraft, type ChangeSaleDraft } from "../hooks/use-sale-draft"
import { useSaleScans, type RefusedRead } from "../hooks/use-sale-scans"
import { useSubmitSale } from "../hooks/use-submit-sale"
import {
  saleUnitConflict,
  salesErrorMessage,
} from "../utils/describe-sales-error"
import {
  addSaleLine,
  removeSaleLine,
  saleSubtotal,
  type SaleDraft,
} from "../utils/sale-draft"
import { PAYMENT_WORDS, resolveDiscount, settleRows } from "../utils/sale-money"
import { saleProblem } from "../utils/sale-request"
import { DiscountField } from "./discount-field"
import { PaymentRowsField, type PaymentRowsWords } from "./payment-rows-field"
import { SaleCustomer, useCustomerPicker } from "./sale-customer"
import { SaleLines } from "./sale-lines"
import { SaleNoStore } from "./sale-no-store"
import { SaleTotals } from "./sale-totals"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }
const TITLE = "Nova venda"

const PAYMENT_ROWS_WORDS: PaymentRowsWords = {
  legend: "Pagamento",
  split: "Dividir pagamento",
  nothing: "Nada a receber: o desconto cobre a venda toda.",
}

/** Before the first label, there's nothing to pay, and no discount to blame. */
const EMPTY_SALE_ROWS_WORDS: PaymentRowsWords = {
  ...PAYMENT_ROWS_WORDS,
  nothing: "Nada a receber ainda: leia as etiquetas dos itens.",
}

/** A sale with no answer: it may have been made; the retry is safe. */
export const UNCERTAIN_SALE =
  "Não deu para confirmar se a venda foi registrada. Toque em “Tentar de novo”: se ela já foi registrada, não se repete."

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

function SendFailure(props: { error: unknown; uncertain: boolean }) {
  if (props.uncertain) return <ErrorAlert message={UNCERTAIN_SALE} />
  if (!props.error) return null
  const message = salesErrorMessage(props.error)
  return (
    <ErrorAlert
      message={
        saleUnitConflict(props.error)
          ? `${message} Tire-a da venda e tente de novo.`
          : message
      }
    />
  )
}

function SaleActions(props: {
  locked: boolean
  pending: boolean
  onScan: () => void
  onSend: () => void
}) {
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
          label={props.locked ? "Tentar de novo" : "Finalizar venda"}
          pendingLabel="Finalizando"
          onClick={props.onSend}
        />
      </div>
    </div>
  )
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
      {props.problem && <ErrorAlert message={props.problem} />}
      {props.notice && <ErrorAlert message={props.notice} />}
      <RefusedReads reads={props.refused} />
      <SaleLines
        lines={draft.lines}
        onRemove={
          draft.uncertain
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
  const { draft, change, finish } = useSaleDraft(
    user.user_id,
    store?.id ?? null
  )
  const [scanning, setScanning] = useState(false)
  const [tried, setTried] = useState(false)
  const submission = useSubmitSale({ draft, change, finish })
  const scans = useSaleScans({
    storeId: draft.storeId,
    codes: draft.lines.map((line) => line.code),
    onSellable: (line) => change((d) => addSaleLine(d, line)),
  })
  const [today] = useState(companyToday)
  const money = useSaleMoney(draft, tried, today)
  const picker = useCustomerPicker((customer) =>
    change((d) => ({ ...d, customer }))
  )
  const locked = draft.uncertain
  const send = () => {
    setTried(true)
    if (saleProblem(draft, today) === null) submission.submit()
  }
  const storeName = stores.find((s) => s.id === draft.storeId)?.name
  const count = draft.lines.length
  return (
    <Page
      title={TITLE}
      back={BACK}
      primaryAction={
        <SaleActions
          locked={locked}
          pending={submission.mutation.isPending}
          onScan={() => setScanning(true)}
          onSend={send}
        />
      }
    >
      {storeName && (
        <p className="text-base">
          <span className="text-muted-foreground">Loja: </span>
          {storeName}
        </p>
      )}
      <ItemsSection
        draft={draft}
        change={change}
        notice={scans.notice}
        refused={scans.refused}
        problem={
          tried && count === 0
            ? "Leia a etiqueta de cada item vendido."
            : money.fiadoProblem
        }
        sendFailure={
          <SendFailure error={submission.mutation.error} uncertain={locked} />
        }
      />
      <SaleCustomer
        customer={draft.customer}
        locked={locked}
        onChoose={picker.choose}
        onChange={(customer) => change((d) => ({ ...d, customer }))}
      />
      {picker.overlay}
      <section aria-labelledby="sale-money" className="flex flex-col gap-4">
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
        <PaymentRowsField
          words={
            money.subtotal === 0 ? EMPTY_SALE_ROWS_WORDS : PAYMENT_ROWS_WORDS
          }
          rows={draft.payments}
          targetCents={money.total}
          problem={money.paymentProblem}
          disabled={locked}
          fiado={{
            today,
            hasCustomer: draft.customer !== null,
            onChooseCustomer: picker.choose,
          }}
          onChange={(payments) => change((d) => ({ ...d, payments }))}
        />
      </section>
      <BarcodeScanner
        open={scanning}
        title="Ler etiquetas"
        formats={["qr_code"]}
        onClose={() => setScanning(false)}
        onDetected={({ value }) => scans.read(value)}
        feedback={
          <ScanTally notice={scans.notice} verdict={scans.verdict?.text}>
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
 * method by default, "Dividir pagamento" for more) and "Finalizar venda",
 * pinned at the bottom. The draft and its idempotency key survive a call
 * or a reload; a lost answer locks it to "Tentar de novo" with the same
 * key. A sale with nothing read happens in the current store (the route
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

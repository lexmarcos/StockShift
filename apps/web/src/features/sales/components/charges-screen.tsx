import { useState } from "react"
import { Link, useNavigate } from "react-router"

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { LoadMoreButton } from "@/components/feedback/load-more-button"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import { deviceStorage } from "@/lib/device-storage"
import type { CardCharge } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

import { useUnusedCardCharges } from "../api/get-unused-card-charges"
import { chargeIntoDraft, draftHolds } from "../utils/charge-draft"
import { salesErrorMessage } from "../utils/describe-sales-error"
import { cardWords } from "../utils/payment-methods"
import { loadSaleDraft, saveSaleDraft } from "../utils/sale-draft"
import { ChargeTaskOverlay } from "./charge-task-overlay"
import { SaleNoStore } from "./sale-no-store"

const BACK = { to: paths.sales.list.getHref(), label: "Vendas" }
const LABEL = "Cobranças sem venda"

function ChargeItem(props: {
  charge: CardCharge
  /** It pays (or is waiting in) the sale open on this device. */
  inDraft: boolean
  onResolve: () => void
}) {
  const { charge } = props
  const open = charge.status === "open"
  const amount = formatBrl(charge.amount_cents)
  return (
    <li className="flex flex-col gap-3 border-b px-4 py-3 last:border-b-0">
      <div className="flex items-start gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">
            {cardWords(charge.method, charge.installments)}
          </span>
          <span className="text-sm text-muted-foreground">
            {formatMoment(charge.created_at)}
          </span>
          <span className="text-sm">
            {open ? "Sem resposta" : "Aprovada, sem venda"}
            {charge.codes && ` · autorização ${charge.codes.aut}`}
          </span>
        </span>
        <span className="shrink-0 text-base font-medium tabular-nums">
          {amount}
        </span>
      </div>
      {props.inDraft ? (
        <p className="flex flex-col gap-2 text-base">
          Esta cobrança é da venda aberta neste aparelho.
          <Link
            to={paths.sales.newSale.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Ir para a venda
          </Link>
        </p>
      ) : (
        <Button
          variant="outline"
          size="lg"
          aria-label={`${open ? "Responder" : "Resolver"} cobrança de ${amount}`}
          onClick={props.onResolve}
        >
          {open ? "Responder" : "Resolver"}
        </Button>
      )}
    </li>
  )
}

/** The charge goes into the sale open on this device, or says why it can't. */
function useChargeInSale() {
  const { user_id } = useUser()
  const navigate = useNavigate()
  const [storage] = useState(deviceStorage)
  const [draft] = useState(() => loadSaleDraft(storage, user_id))
  const use = (charge: CardCharge): string | null => {
    const result = chargeIntoDraft(loadSaleDraft(storage, user_id), charge)
    if ("problem" in result) return result.problem
    saveSaleDraft(storage, user_id, result.draft)
    void navigate(paths.sales.newSale.getHref())
    return null
  }
  return { draft, use }
}

function ChargeList({ storeId }: { storeId: string }) {
  const charges = useUnusedCardCharges(storeId)
  const { draft, use } = useChargeInSale()
  const { task, key, start, overlay } = useOverlayTask<CardCharge>()
  if (charges.isPending) return <ListSkeleton label="Carregando as cobranças" />
  if (charges.isError)
    return (
      <ListFailure
        error={charges.error}
        onRetry={() => void charges.refetch()}
        describe={salesErrorMessage}
      />
    )
  const items = charges.data.pages.flatMap((page) => page.items)
  return (
    <div className="flex flex-col gap-3">
      {items.length === 0 ? (
        <p className="text-base text-muted-foreground">
          Nenhuma cobrança pendente: todas viraram venda ou já foram resolvidas.
        </p>
      ) : (
        <ul
          aria-label={LABEL}
          className="flex flex-col overflow-hidden rounded-2xl border"
        >
          {items.map((charge) => (
            <ChargeItem
              key={charge.id}
              charge={charge}
              inDraft={draftHolds(draft, { id: charge.id })}
              onResolve={() => start(charge)}
            />
          ))}
        </ul>
      )}
      {charges.hasNextPage && (
        <LoadMoreButton
          loading={charges.isFetchingNextPage}
          onLoad={() => void charges.fetchNextPage()}
        />
      )}
      {task && (
        <ChargeTaskOverlay key={key} {...overlay} charge={task} onUse={use} />
      )}
    </div>
  )
}

/**
 * "Cobranças sem venda": what InfinitePay's app charged (or may have
 * charged: nobody answered) in the current store and no sale used, newest
 * first. Each is answered, put in a sale, or marked as given back; one
 * that belongs to the sale open on this device is dealt with there.
 *
 * @example <ChargesScreen />
 */
export function ChargesScreen() {
  const { store } = useCurrentStore()
  return (
    <Page title={LABEL} back={BACK}>
      {store === null ? (
        <SaleNoStore />
      ) : (
        <>
          <p className="text-base text-muted-foreground">
            Cartões cobrados no InfinitePay que ainda não entraram em nenhuma
            venda da loja {store.name}.
          </p>
          <ChargeList key={store.id} storeId={store.id} />
          {/* Vendas links them only while one is open: this way is always here. */}
          <p className="text-base text-muted-foreground">
            Cobrou por link?{" "}
            <Link
              to={paths.sales.paymentLinks.getHref()}
              className="text-link underline-offset-4 hover:underline"
            >
              Ver links de pagamento
            </Link>
          </p>
        </>
      )}
    </Page>
  )
}

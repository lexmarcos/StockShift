import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { useEffect, useRef, type RefObject } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { ApiError } from "@/lib/api-client"
import { useShowToast, type Notice } from "@/lib/toasts"
import type { CreateSaleRequest, Sale } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { getSale } from "../api/get-sale"
import { getUnitForSale } from "../api/get-unit-for-sale"
import { sendSale } from "../api/send-sale"
import { invalidateSales } from "../api/use-sales-mutation"
import { aboutCharge } from "../utils/describe-charge-error"
import { salesErrorMessage, serverTotal } from "../utils/describe-sales-error"
import { earlierSaleId } from "../utils/earlier-sale"
import { newSaleDraft, startSaleIn, type SaleDraft } from "../utils/sale-draft"
import { saleRequest } from "../utils/sale-request"
import { afterSaleFailure, askingSale, awaitsSale } from "../utils/sale-sending"
import { mayBeRecorded } from "../utils/sent-request"
import { refreshCharges } from "./use-charge-step"
import type { ChangeSaleDraft, SettleSaleDraft } from "./use-sale-draft"

/** One sale on its way: what went out, and the draft as it was before. */
type SentSale = {
  request: CreateSaleRequest
  /** An earlier send with this key had no answer. */
  retry: boolean
  draft: SaleDraft
  /** The draft's key once this one is known to have recorded nothing. */
  nextKey: string
}

const SENDING_SALE = ["sales", "sending"] as const

/**
 * Reads each line's price again after the server's total disagreed with
 * the screen's (a store price changed since the scan).
 */
async function refreshPrices(draft: SaleDraft, change: ChangeSaleDraft) {
  const store = draft.storeId
  if (store === null) return
  const units = await Promise.all(
    draft.lines.map((line) =>
      getUnitForSale(line.code, store).catch(() => null)
    )
  )
  change((current) => ({
    ...current,
    lines: current.lines.map((line) => {
      const fresh = units.find((unit) => unit?.code === line.code)
      return fresh ? { ...line, priceCents: fresh.price_cents } : line
    }),
  }))
}

/** Sends the sale and settles the draft with the answer, whoever is still on screen. */
async function deliver(
  sent: SentSale,
  settle: SettleSaleDraft,
  nextSale: () => SaleDraft
): Promise<Sale> {
  const { request, retry, draft, nextKey } = sent
  const key = request.idempotency_key
  try {
    const sale = await sendSale(request, retry)
    settle(key, nextSale)
    return sale
  } catch (error) {
    const earlierId = earlierSaleId(error)
    const earlier =
      earlierId === null ? null : await getSale(earlierId).catch(() => null)
    const failure = { error, retry, pickedDay: draft.soldOn, earlier }
    settle(key, (d) => afterSaleFailure(d, failure, () => nextKey))
    throw error
  }
}

/** Said when she left "Nova venda" before the answer; null when something else already spoke. */
function failedElsewhere(error: unknown, retry: boolean): Notice | null {
  // "Sua sessão terminou" is said for every screen.
  if (error instanceof ApiError && error.status === 401) return null
  const title =
    earlierSaleId(error) !== null
      ? "A venda não foi registrada: o envio encontrou uma venda anterior. Abra “Nova venda” para ver."
      : mayBeRecorded(error, retry)
        ? "Não deu para confirmar a venda. Abra “Nova venda” e toque em “Tentar de novo”."
        : `A venda não foi registrada. ${salesErrorMessage(error)} Ela está em “Nova venda”.`
  return { tone: "warning", title }
}

/** Whether the screen is still there when an answer comes. */
function useOnScreen(): RefObject<boolean> {
  const onScreen = useRef(false)
  useEffect(() => {
    onScreen.current = true
    return () => {
      onScreen.current = false
    }
  }, [])
  return onScreen
}

/**
 * "Finalizar venda": locks the draft on the device, then sends it with its
 * own idempotency key (`utils/sale-sending.ts`). On success the draft is
 * forgotten and the sale opens; with an unknown outcome the draft stays
 * locked on the key and the day for the retry; a 4xx recorded nothing, so
 * the next send gets a new key (a changed price refreshes the lines; a
 * refused card charge, its row). The answer settles the draft and is said
 * in a toast even when she left the screen: these callbacks belong to the
 * mutation, not to the `mutate` call, whose own never run after an unmount.
 *
 * `submit` takes the draft to send, the one on the device now: "Sim,
 * aprovou" sends it from an answer that may come after this screen last
 * rendered, or once it is gone. `pending`: a sale is on its way, sent from
 * here or from a "Nova venda" she left. `onFailed` runs once a failure is
 * on this screen.
 *
 * @example const { submit, error, pending } = useSubmitSale({ draft, change, settle, currentStoreId })
 */
export function useSubmitSale(options: {
  draft: SaleDraft
  change: ChangeSaleDraft
  settle: SettleSaleDraft
  currentStoreId: string | null
}) {
  const { draft, change, settle, currentStoreId } = options
  const navigate = useNavigate()
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const onScreen = useOnScreen()
  const onItsWay = useIsMutating({ mutationKey: SENDING_SALE }) > 0

  const made = (sale: Sale) => {
    const title = `Venda finalizada: ${formatBrl(sale.total_cents)}`
    const open = () => navigate(paths.sales.sale.getHref(sale.id))
    if (!onScreen.current)
      return notify({
        tone: "success",
        title,
        action: { label: "Ver venda", onAction: () => void open() },
      })
    notify({ tone: "success", title })
    void navigate(paths.sales.sale.getHref(sale.id), { replace: true })
  }
  const failed = (error: unknown, sent: SentSale) => {
    const amend: ChangeSaleDraft = (edit) => settle(sent.nextKey, edit)
    if (serverTotal(error) !== null) void refreshPrices(sent.draft, amend)
    if (aboutCharge(error))
      void refreshCharges({ draft: sent.draft, change: amend })
    const notice = onScreen.current ? null : failedElsewhere(error, sent.retry)
    if (notice) notify(notice)
  }

  const send = useMutation({
    mutationKey: SENDING_SALE,
    mutationFn: (sent: SentSale) =>
      deliver(sent, settle, () => startSaleIn(newSaleDraft(), currentStoreId)),
    // Without a connection it fails at once instead of waiting for one with
    // the draft locked: the retry is hers, and safe.
    networkMode: "always",
    onSuccess: made,
    onError: failed,
    onSettled: () => void invalidateSales(queryClient),
  })
  const submit = (now: SaleDraft, onFailed: () => void) => {
    const request = saleRequest(now)
    if (typeof request === "string") return
    // A second tap before the button shows it is busy.
    if (queryClient.isMutating({ mutationKey: SENDING_SALE }) > 0) return
    change(askingSale)
    const retry = awaitsSale(now)
    send.mutate(
      { request, retry, draft: now, nextKey: randomUuid() },
      { onError: onFailed }
    )
  }
  return {
    submit,
    /** What the last send from this screen ended in. */
    error: send.error,
    reset: send.reset,
    pending: onItsWay && awaitsSale(draft),
  }
}

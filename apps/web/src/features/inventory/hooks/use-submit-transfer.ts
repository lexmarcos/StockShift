import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useSending } from "@/hooks/use-sending"
import { earlierRecordId } from "@/lib/sent-request"
import { useShowToast } from "@/lib/toasts"
import type { CreateTransferRequest, Transfer } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { createTransfer } from "../api/create-transfer"
import { getTransfer } from "../api/get-transfer"
import { invalidateInventory } from "../api/use-inventory-mutation"
import { leftBehindNotice } from "../utils/left-behind"
import {
  newTransferDraft,
  startTransferFrom,
  type TransferDraft,
} from "../utils/transfer-draft"
import {
  afterTransferFailure,
  askingTransfer,
  transferRequest,
} from "../utils/transfer-sending"
import type {
  ChangeTransferDraft,
  SettleTransferDraft,
} from "./use-transfer-draft"

/** One transfer on its way. */
type SentTransfer = {
  request: CreateTransferRequest
  /** An earlier send with this key had no answer. */
  retry: boolean
}

const SENDING_TRANSFER = ["stock", "sending-transfer"] as const

/** Sends the transfer and settles the draft with the answer, whoever is still on screen. */
async function deliver(
  { request, retry }: SentTransfer,
  settle: SettleTransferDraft,
  nextTransfer: () => TransferDraft
): Promise<Transfer> {
  const key = request.idempotency_key
  try {
    const transfer = await createTransfer(request)
    settle(key, nextTransfer)
    return transfer
  } catch (error) {
    const transferId = earlierRecordId(error, "transfer")
    const earlier =
      transferId === null
        ? null
        : await getTransfer(transferId).catch(() => null)
    settle(key, (d) => afterTransferFailure(d, { error, retry, earlier }))
    throw error
  }
}

/**
 * "Transferir": locks the draft on the device, then sends it with its own
 * idempotency key (`utils/transfer-sending.ts`). On success the draft is
 * forgotten and the transfer opens; with an unknown outcome the draft stays
 * locked on its key for the retry; a 4xx recorded nothing, so the next send
 * gets a new key. The answer settles the draft and is said in a toast even
 * when she left the screen (`useSending`). `onFailed` runs once a failure
 * is on this screen.
 *
 * @example const { submit, pending, error } = useSubmitTransfer({ draft, change, settle, currentStoreId })
 */
export function useSubmitTransfer(options: {
  draft: TransferDraft
  change: ChangeTransferDraft
  settle: SettleTransferDraft
  currentStoreId: string | null
}) {
  const { draft, change, settle, currentStoreId } = options
  const navigate = useNavigate()
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const made = (transfer: Transfer, onScreen: boolean) => {
    const title = `Transferência criada: ${unitCount(transfer.units.length)}`
    const open = (replace: boolean) =>
      void navigate(paths.stock.transfer.getHref(transfer.id), { replace })
    if (onScreen) {
      notify({ tone: "success", title })
      open(true)
      return
    }
    const action = { label: "Ver transferência", onAction: () => open(false) }
    notify({ tone: "success", title, action })
  }
  const { send, onItsWay, error, reset } = useSending({
    mutationKey: SENDING_TRANSFER,
    deliver: (sent: SentTransfer) =>
      deliver(sent, settle, () =>
        startTransferFrom(newTransferDraft(), currentStoreId)
      ),
    onAnswer: (transfer, _, onScreen) => made(transfer, onScreen),
    onFailure: (failure, { retry }, onScreen) => {
      const notice = onScreen
        ? null
        : leftBehindNotice("transfer", failure, retry)
      if (notice) notify(notice)
    },
    onSettled: () => void invalidateInventory(queryClient),
  })
  const submit = (onFailed: () => void) => {
    const request = transferRequest(draft)
    if (!request) return
    send(() => {
      change(askingTransfer)
      return { request, retry: draft.uncertain }
    }, onFailed)
  }
  return {
    submit,
    /** The transfer is on its way, sent from here or from a screen she left. */
    pending: onItsWay && draft.uncertain,
    /** What the last send from this screen ended in. */
    error,
    reset,
  }
}

import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useSending } from "@/hooks/use-sending"
import type { KeyValueStorage } from "@/lib/device-storage"
import { earlierRecordId } from "@/lib/sent-request"
import { useShowToast } from "@/lib/toasts"
import type { CreateEntryRequest, Entry } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { createEntry } from "../api/create-entry"
import { getEntry } from "../api/get-entry"
import { invalidateInventory } from "../api/use-inventory-mutation"
import {
  draftUnitCount,
  newEntryDraft,
  startEntryIn,
  type EntryDraft,
} from "../utils/entry-draft"
import { entryRequest } from "../utils/entry-request"
import { afterEntryFailure, askingEntry } from "../utils/entry-sending"
import { PRINT_NOW_STATE } from "../utils/labels"
import { rememberCosts } from "../utils/last-costs"
import { leftBehindNotice } from "../utils/left-behind"
import type { ChangeEntryDraft, SettleEntryDraft } from "./use-entry-draft"

/** One entry on its way. */
type SentEntry = {
  request: CreateEntryRequest
  /** An earlier send with this key had no answer. */
  retry: boolean
}

const SENDING_ENTRY = ["stock", "sending-entry"] as const

/** Sends the entry and settles the draft with the answer, whoever is still on screen. */
async function deliver(
  { request, retry }: SentEntry,
  settle: SettleEntryDraft,
  nextEntry: (sent: EntryDraft) => EntryDraft
): Promise<Entry> {
  const key = request.idempotency_key
  try {
    const entry = await createEntry(request)
    settle(key, nextEntry)
    return entry
  } catch (error) {
    const entryId = earlierRecordId(error, "entry")
    const earlier =
      entryId === null ? null : await getEntry(entryId).catch(() => null)
    settle(key, (d) => afterEntryFailure(d, { error, retry, earlier }))
    throw error
  }
}

/**
 * "Registrar entrada": locks the draft on the device, then sends it with its
 * own idempotency key (`utils/entry-sending.ts`). On success the draft is
 * forgotten (its "Sem cadastro" codes stay for the next one: those items
 * were set aside, still to be registered), the costs are remembered and the
 * entry opens with its label overlay (`PRINT_NOW_STATE`); with an unknown
 * outcome the draft stays locked on its key for the retry; a 4xx recorded
 * nothing, so the next send gets a new key. The answer settles the draft and
 * is said in a toast, with the way to the labels, even when she left the
 * screen (`useSending`). `onFailed` runs once a failure is on this screen.
 *
 * @example const { submit, pending, error } = useSubmitEntry({ draft, change, settle, storage, userId, currentStoreId })
 */
export function useSubmitEntry(options: {
  draft: EntryDraft
  change: ChangeEntryDraft
  settle: SettleEntryDraft
  storage: KeyValueStorage
  userId: string
  currentStoreId: string | null
}) {
  const { draft, change, settle, currentStoreId } = options
  const navigate = useNavigate()
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const nextEntry = (sent: EntryDraft): EntryDraft => ({
    ...startEntryIn(newEntryDraft(), currentStoreId),
    missedCodes: sent.missedCodes,
  })
  const recorded = (entry: Entry, onScreen: boolean) => {
    rememberCosts(options.storage, options.userId, entry)
    const title = `Entrada registrada: ${unitCount(draftUnitCount(entry))}`
    const open = (replace: boolean) =>
      void navigate(paths.stock.entry.getHref(entry.id), {
        replace,
        state: PRINT_NOW_STATE,
      })
    if (onScreen) {
      notify({ tone: "success", title })
      open(true)
      return
    }
    const action = { label: "Ver etiquetas", onAction: () => open(false) }
    notify({ tone: "success", title, action })
  }
  const { send, onItsWay, error, reset } = useSending({
    mutationKey: SENDING_ENTRY,
    deliver: (sent: SentEntry) => deliver(sent, settle, nextEntry),
    onAnswer: (entry, _, onScreen) => recorded(entry, onScreen),
    onFailure: (failure, { retry }, onScreen) => {
      const notice = onScreen ? null : leftBehindNotice("entry", failure, retry)
      if (notice) notify(notice)
    },
    onSettled: () => void invalidateInventory(queryClient),
  })
  const submit = (onFailed: () => void) =>
    send(() => {
      const request = entryRequest(draft)
      change(askingEntry)
      return { request, retry: draft.uncertain }
    }, onFailed)
  return {
    submit,
    /** The entry is on its way, sent from here or from a screen she left. */
    pending: onItsWay && draft.uncertain,
    /** What the last send from this screen ended in. */
    error,
    reset,
  }
}

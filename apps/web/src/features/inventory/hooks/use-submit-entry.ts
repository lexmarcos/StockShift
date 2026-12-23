import { useState } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import type { KeyValueStorage } from "@/lib/device-storage"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import { useShowToast } from "@/lib/toasts"
import { randomUuid } from "@/utils/random-uuid"
import { unitCount } from "@/utils/variant-words"

import { useCreateEntry } from "../api/create-entry"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { draftUnitCount, type EntryDraft } from "../utils/entry-draft"
import { entryRequest } from "../utils/entry-request"
import { PRINT_NOW_STATE } from "../utils/labels"
import { rememberCosts } from "../utils/last-costs"

/**
 * "Registrar entrada": sends the draft with its own idempotency key; on
 * success forgets the draft, remembers the costs and opens the entry with
 * its label overlay already open (`PRINT_NOW_STATE`); on a failure with an unknown outcome marks the
 * draft `uncertain` and keeps its key for the retry.
 *
 * @example const { submit, pending, error } = useSubmitEntry({ draft, change, finish, storage, userId })
 */
export function useSubmitEntry(options: {
  draft: EntryDraft
  change: (edit: (draft: EntryDraft) => EntryDraft) => void
  finish: () => void
  storage: KeyValueStorage
  userId: string
}) {
  const navigate = useNavigate()
  const notify = useShowToast()
  const [error, setError] = useState<string | null>(null)
  const create = useCreateEntry()
  const submit = () => {
    setError(null)
    create.mutate(entryRequest(options.draft), {
      onSuccess: (entry) => {
        rememberCosts(options.storage, options.userId, entry)
        options.finish()
        const units = unitCount(draftUnitCount(entry))
        notify({ tone: "success", title: `Entrada registrada: ${units}` })
        void navigate(paths.stock.entry.getHref(entry.id), {
          replace: true,
          state: PRINT_NOW_STATE,
        })
      },
      onError: (failure) => {
        // Unknown outcome: keep the key, the retry must be the same request.
        // A 4xx recorded nothing: the next try is a new request (she may edit).
        const uncertain = outcomeUnknown(failure)
        options.change((draft) => ({
          ...draft,
          uncertain,
          idempotencyKey: uncertain ? draft.idempotencyKey : randomUuid(),
        }))
        setError(uncertain ? null : inventoryErrorMessage(failure))
      },
    })
  }
  return { submit, pending: create.isPending, error }
}

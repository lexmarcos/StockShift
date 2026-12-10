import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useShowToast } from "@/lib/toasts"

import { useCreateTransfer } from "../api/create-transfer"
import { outcomeUnknown } from "../utils/describe-inventory-error"
import { randomUuid } from "../utils/random-uuid"
import type { TransferDraft } from "../utils/transfer-draft"
import { unitCount } from "../utils/variant-words"

/**
 * "Transferir": sends the draft with its own idempotency key. On success
 * forgets the draft and opens the transfer; with an unknown outcome marks
 * the draft `uncertain` and keeps the key for the retry; a 4xx recorded
 * nothing, so the next send gets a new key.
 *
 * @example const { submit, mutation } = useSubmitTransfer({ draft, change, finish })
 */
export function useSubmitTransfer(options: {
  draft: TransferDraft
  change: (edit: (draft: TransferDraft) => TransferDraft) => void
  finish: () => void
}) {
  const navigate = useNavigate()
  const notify = useShowToast()
  const create = useCreateTransfer()
  const submit = () => {
    const { draft } = options
    if (!draft.fromStoreId || !draft.toStoreId || draft.codes.length === 0)
      return
    create.mutate(
      {
        idempotency_key: draft.idempotencyKey,
        from_store_id: draft.fromStoreId,
        to_store_id: draft.toStoreId,
        unit_codes: draft.codes,
      },
      {
        onSuccess: (transfer) => {
          options.finish()
          const units = unitCount(transfer.units.length)
          notify({ tone: "success", title: `Transferência criada: ${units}` })
          void navigate(paths.stock.transfer.getHref(transfer.id), {
            replace: true,
          })
        },
        onError: (failure) => {
          const uncertain = outcomeUnknown(failure)
          options.change((d) => ({
            ...d,
            uncertain,
            idempotencyKey: uncertain ? d.idempotencyKey : randomUuid(),
          }))
        },
      }
    )
  }
  return { submit, mutation: create }
}

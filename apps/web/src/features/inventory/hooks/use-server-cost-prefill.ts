import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useRef } from "react"

import { formatAmount } from "@/utils/money"

import { getLastCostQueryOptions } from "../api/get-last-costs"
import type { EntryDraft } from "../utils/entry-draft"
import { withServerCost } from "../utils/last-costs"

/** Cents, or null: none recorded, hidden (no `costs.view`), offline or failed. */
async function companyLastCost(
  queryClient: QueryClient,
  variantId: string
): Promise<number | null> {
  try {
    return await queryClient.fetchQuery(getLastCostQueryOptions(variantId))
  } catch {
    // Only a prefill: the line keeps the cost it was born with.
    return null
  }
}

/**
 * Gives a line the entry just added the company's last recorded cost when
 * the API answers (`withServerCost`: never over a cost she typed). Only
 * while she edits the list (`editing`): once she opens the review, what she
 * sees is what goes. Call it when the line is made, in the same task as the
 * `change` that adds it (never inside an updater): the answer lands in a
 * later microtask at the earliest, so that change goes first.
 *
 * @example const prefill = useServerCostPrefill(change, !reviewing); prefill(line, kaiak.id); change((d) => addVariant(d, kaiak, line))
 */
export function useServerCostPrefill(
  change: (edit: (draft: EntryDraft) => EntryDraft) => void,
  editing: boolean
) {
  const queryClient = useQueryClient()
  const open = useRef(editing)
  useEffect(() => {
    open.current = editing
  }, [editing])
  return useCallback(
    (line: { id: string; cost?: string }, variantId: string) => {
      void companyLastCost(queryClient, variantId).then((cents) => {
        if (cents === null || !open.current) return
        change((draft) => withServerCost(draft, line, formatAmount(cents)))
      })
    },
    [queryClient, change]
  )
}

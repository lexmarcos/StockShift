import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"

import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import {
  accepted,
  refused,
  type ReadOutcome,
  type ReadVerdict,
} from "@/components/scanner/read-verdict"
import { ApiError } from "@/lib/api-client"
import { variantTitle } from "@/utils/variant-words"

import { getUnitQueryOptions } from "../api/get-unit"
import { unitBlock } from "../components/batch-unit-row"
import { unitConflictWords } from "../utils/describe-inventory-error"

/**
 * What the camera says of a label just listed: the unit's row marks it too,
 * behind the scanner. Not checked (no answer), it stays listed: the API
 * checks again when the list goes.
 */
async function judgeUnit(
  queryClient: QueryClient,
  code: string,
  storeId: string | null
): Promise<ReadOutcome> {
  try {
    const unit = await queryClient.fetchQuery({
      ...getUnitQueryOptions(code),
      // Without a connection it says so at once, instead of waiting for one.
      networkMode: "always",
      retry: false,
    })
    const title = `${code} · ${variantTitle(unit.variant)}`
    const block = storeId === null ? null : unitBlock(unit, storeId)
    return block
      ? refused(`${title}: ${unitConflictWords(block)}. Tire da lista.`)
      : accepted(title)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404)
      return refused(`${code}: ${unitConflictWords("missing")}. Tire da lista.`)
    return accepted(`${code} na lista, sem conferir agora`)
  }
}

/**
 * Reading labels into a list of units leaving `storeId` ("Nova
 * transferência", "Dar baixa em várias"). A label goes into the list at
 * once; the camera then says whether that unit can leave (`outcome`).
 * `notice`: why the last read isn't in the list, for the page.
 *
 * @example const reads = useListReads({ storeId, codes, add }); <BarcodeScanner onDetected={({ value }) => reads.read(value)} />
 */
export function useListReads(options: {
  storeId: string | null
  codes: readonly string[]
  add: (code: string) => void
  /** How many fit, and what to say to one more. */
  limit?: { most: number; words: string }
}) {
  const { storeId, codes, add, limit } = options
  const queryClient = useQueryClient()
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [outcome, setOutcome] = useState<ReadOutcome | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const turnAway = (why: string): ReadVerdict => {
    setNotice(why)
    setOutcome(refused(why))
    return "refused"
  }
  const judge = async (code: string): Promise<ReadVerdict> => {
    const said = await judgeUnit(queryClient, code, storeId)
    setOutcome(said)
    return said.verdict
  }
  const read = (raw: string): ReadVerdict | Promise<ReadVerdict> => {
    const label = readUnitLabel(raw)
    if (label.kind !== "unit") return turnAway(labelReadNotice(label))
    if (limit && codes.length >= limit.most) return turnAway(limit.words)
    setNotice(null)
    add(label.code)
    const answer = queue.current.then(() => judge(label.code))
    queue.current = answer
    return answer
  }
  return { read, outcome, notice }
}

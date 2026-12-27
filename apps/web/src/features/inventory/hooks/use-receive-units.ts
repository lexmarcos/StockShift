import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useRef, useState } from "react"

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
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { Transfer } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"

import { getTransferQueryOptions } from "../api/get-transfer"
import { receiveTransferUnits } from "../api/receive-transfer-units"
import { invalidateInventory } from "../api/use-inventory-mutation"
import type { ReadProblem } from "../components/read-problems"
import {
  inventoryErrorMessage,
  notInTransfer,
} from "../utils/describe-inventory-error"

/**
 * Receiving a transfer at its destination, one label at a time, in the
 * order read: each answer updates the transfer on screen (the unit's line
 * flips to "Recebida"); a code not in the transfer or without an answer
 * stays listed with its message. Stock refetches when the scanner closes
 * (`settle`), not between reads.
 *
 * @example const receipt = useReceiveUnits(transfer.id); <BarcodeScanner onDetected={({ value }) => receipt.read(value)} onClose={receipt.settle} />
 */
export function useReceiveUnits(transferId: string) {
  const queryClient = useQueryClient()
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [problems, setProblems] = useState<ReadProblem[]>([])
  const [outcome, setOutcome] = useState<ReadOutcome | null>(null)
  const { queryKey } = getTransferQueryOptions(transferId)
  const current = () => queryClient.getQueryData<Transfer>(queryKey)
  const drop = (code: string) =>
    setProblems((list) => list.filter((p) => p.code !== code))
  const say = (said: ReadOutcome): ReadVerdict => {
    setOutcome(said)
    return said.verdict
  }
  const send = async (code: string): Promise<ReadVerdict> => {
    try {
      const transfer = await receiveTransferUnits(transferId, [code])
      queryClient.setQueryData(queryKey, transfer)
      drop(code)
      const unit = transfer.units.find((u) => u.code === code)
      return say(
        accepted(
          `${code} recebida${unit ? ` · ${variantTitle(unit.variant)}` : ""}`
        )
      )
    } catch (error) {
      const problem = receiptProblem(code, error)
      setProblems((list) => [...list.filter((p) => p.code !== code), problem])
      return say(refused(problem.message))
    }
  }
  const enqueue = (code: string): Promise<ReadVerdict> => {
    const answer = queue.current.then(() => send(code))
    queue.current = answer
    return answer
  }
  const read = (raw: string): ReadVerdict | Promise<ReadVerdict> => {
    const label = readUnitLabel(raw)
    if (label.kind !== "unit") return say(refused(labelReadNotice(label)))
    const unit = current()?.units.find((u) => u.code === label.code)
    if (unit?.state === "received")
      return say(accepted(`${label.code} já tinha sido recebida`))
    return enqueue(label.code)
  }
  const settle = useCallback(
    () => void invalidateInventory(queryClient),
    [queryClient]
  )
  const retry = (code: string) => void enqueue(code)
  return { read, retry, problems, outcome, settle }
}

function receiptProblem(code: string, error: unknown): ReadProblem {
  if (notInTransfer(error))
    return {
      code,
      message: `${code} não faz parte desta transferência. Separe a unidade e confira de onde veio.`,
      retry: false,
    }
  if (outcomeUnknown(error))
    return {
      code,
      message: `Não deu para confirmar a chegada de ${code}. Tente de novo.`,
      retry: true,
    }
  return {
    code,
    message: `${code}: ${inventoryErrorMessage(error)}`,
    retry: false,
  }
}

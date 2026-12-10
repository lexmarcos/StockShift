import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useRef, useState } from "react"

import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import { outcomeUnknown } from "@/lib/api-error-message"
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
  const queue = useRef<Promise<void>>(Promise.resolve())
  const [problems, setProblems] = useState<ReadProblem[]>([])
  const [verdict, setVerdict] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { queryKey } = getTransferQueryOptions(transferId)
  const current = () => queryClient.getQueryData<Transfer>(queryKey)
  const drop = (code: string) =>
    setProblems((list) => list.filter((p) => p.code !== code))
  const send = async (code: string) => {
    try {
      const transfer = await receiveTransferUnits(transferId, [code])
      queryClient.setQueryData(queryKey, transfer)
      drop(code)
      const unit = transfer.units.find((u) => u.code === code)
      setVerdict(
        `${code} recebida${unit ? ` · ${variantTitle(unit.variant)}` : ""}`
      )
    } catch (error) {
      const problem = receiptProblem(code, error)
      setProblems((list) => [...list.filter((p) => p.code !== code), problem])
      setVerdict(problem.message)
    }
  }
  const enqueue = (code: string) => {
    queue.current = queue.current.then(() => send(code))
  }
  const read = (raw: string) => {
    const label = readUnitLabel(raw)
    setNotice(labelReadNotice(label))
    if (label.kind !== "unit") return
    const unit = current()?.units.find((u) => u.code === label.code)
    if (unit?.state === "received")
      return setVerdict(`${label.code} já tinha sido recebida`)
    enqueue(label.code)
  }
  const settle = useCallback(
    () => void invalidateInventory(queryClient),
    [queryClient]
  )
  return { read, retry: enqueue, problems, verdict, notice, settle }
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

import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useRef, useState } from "react"

import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/api-error-message"
import type { CountProgress, ScannedUnit } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"

import { getCountQueryOptions } from "../api/get-count"
import { scanCountUnits } from "../api/scan-count-units"
import type { ReadProblem } from "../components/read-problems"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { unexpectedWords } from "../utils/move-words"

/** What the scanner says about one unit the count saw. */
function scanVerdict(scanned: ScannedUnit): string {
  const title = variantTitle(scanned.unit.variant)
  if (scanned.expected) return `${scanned.unit.code} conferida · ${title}`
  const why = scanned.why ? unexpectedWords(scanned.why) : "Não esperada"
  return `${scanned.unit.code} · ${title}: ${why}`
}

function scanProblem(code: string, error: unknown): ReadProblem {
  if (outcomeUnknown(error))
    return {
      code,
      message: `Não deu para confirmar a leitura de ${code}. Tente de novo.`,
      retry: true,
    }
  if (error instanceof ApiError && error.status === 404)
    return {
      code,
      message: `Nenhuma unidade com a etiqueta ${code}. Confira se a etiqueta é desta empresa.`,
      retry: false,
    }
  return { code, message: inventoryErrorMessage(error), retry: false }
}

/**
 * Scanning a count with the camera open: one label per request, in the
 * order read; a label read again is a no-op (said, not sent). The running
 * tally comes from each answer; the count itself refetches when the
 * scanner closes (`settle`).
 *
 * @example const scans = useCountScans(count.id); <BarcodeScanner onDetected={({ value }) => scans.read(value)} onClose={scans.settle} />
 */
export function useCountScans(countId: string) {
  const queryClient = useQueryClient()
  const queue = useRef<Promise<void>>(Promise.resolve())
  const seen = useRef(new Set<string>())
  const [progress, setProgress] = useState<CountProgress | null>(null)
  const [problems, setProblems] = useState<ReadProblem[]>([])
  const [verdict, setVerdict] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const send = async (code: string) => {
    try {
      const answer = await scanCountUnits(countId, [code])
      setProgress(answer)
      setProblems((list) => list.filter((p) => p.code !== code))
      const [scanned] = answer.scanned
      setVerdict(scanned ? scanVerdict(scanned) : null)
    } catch (error) {
      const problem = scanProblem(code, error)
      // Not recorded: reading it again must send it again.
      seen.current.delete(code)
      setProblems((list) => [...list.filter((p) => p.code !== code), problem])
      setVerdict(problem.message)
    }
  }
  const enqueue = (code: string) => {
    seen.current.add(code)
    queue.current = queue.current.then(() => send(code))
  }
  const read = (raw: string) => {
    const label = readUnitLabel(raw)
    setNotice(labelReadNotice(label))
    if (label.kind !== "unit") return
    if (seen.current.has(label.code))
      return setVerdict(`${label.code} já foi lida`)
    enqueue(label.code)
  }
  const settle = useCallback(() => {
    void queryClient.invalidateQueries(getCountQueryOptions(countId))
    void queryClient.invalidateQueries({ queryKey: ["stock", "counts"] })
  }, [queryClient, countId])
  return { read, retry: enqueue, progress, problems, verdict, notice, settle }
}

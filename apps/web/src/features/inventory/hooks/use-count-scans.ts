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
import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"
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
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const seen = useRef(new Set<string>())
  const [progress, setProgress] = useState<CountProgress | null>(null)
  const [problems, setProblems] = useState<ReadProblem[]>([])
  const [outcome, setOutcome] = useState<ReadOutcome | null>(null)
  const say = (said: ReadOutcome): ReadVerdict => {
    setOutcome(said)
    return said.verdict
  }
  const send = async (code: string): Promise<ReadVerdict> => {
    try {
      const answer = await scanCountUnits(countId, [code])
      setProgress(answer)
      setProblems((list) => list.filter((p) => p.code !== code))
      const [scanned] = answer.scanned
      // A unit that shouldn't be here is counted all the same: the words say it.
      return say(accepted(scanned ? scanVerdict(scanned) : `${code} conferida`))
    } catch (error) {
      const problem = scanProblem(code, error)
      // Not recorded: reading it again must send it again.
      seen.current.delete(code)
      setProblems((list) => [...list.filter((p) => p.code !== code), problem])
      return say(refused(problem.message))
    }
  }
  const enqueue = (code: string): Promise<ReadVerdict> => {
    seen.current.add(code)
    const answer = queue.current.then(() => send(code))
    queue.current = answer
    return answer
  }
  const read = (raw: string): ReadVerdict | Promise<ReadVerdict> => {
    const label = readUnitLabel(raw)
    if (label.kind !== "unit") return say(refused(labelReadNotice(label)))
    if (seen.current.has(label.code))
      return say(accepted(`${label.code} já foi lida`))
    return enqueue(label.code)
  }
  const settle = useCallback(() => {
    void queryClient.invalidateQueries(getCountQueryOptions(countId))
    void queryClient.invalidateQueries({ queryKey: ["stock", "counts"] })
  }, [queryClient, countId])
  const retry = (code: string) => void enqueue(code)
  return { read, retry, progress, problems, outcome, settle }
}

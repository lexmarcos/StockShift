import { useState } from "react"

import { useOnScreen } from "@/hooks/use-on-screen"
import { mayBeRecorded } from "@/lib/sent-request"
import { useShowToast } from "@/lib/toasts"
import type {
  CreateWriteOffRequest,
  WriteOff,
  WriteOffReason,
} from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import { useCreateWriteOff } from "../api/create-write-off"
import { leftWriteOffNotice } from "../utils/left-behind"
import {
  writeOffProblems,
  type WriteOffChoice,
} from "../utils/write-off-reasons"

/** The request of what she chose; null while it has problems. */
function writeOffRequest(
  choice: WriteOffChoice,
  storeId: string,
  unitCodes: string[]
): CreateWriteOffRequest | null {
  const { reason } = choice
  if (reason === null || Object.keys(writeOffProblems(choice)).length > 0)
    return null
  const note = choice.note.trim()
  return {
    idempotency_key: randomUuid(),
    store_id: storeId,
    unit_codes: unitCodes,
    reason,
    note: note === "" ? null : note,
  }
}

/**
 * A write-off being prepared: reason (`initialReason` to start with) and
 * note, their problems after a first try, and `confirm`. After a lost
 * answer `confirm` sends that same request again, whatever was read or
 * typed since (`uncertain`: the screen locks what it can), so it answers
 * for what was sent. Nothing is kept on the device: a unit leaves the stock
 * once, and its own page says so; when she left the screen, the outcome is
 * said in a toast.
 *
 * @example const writeOff = useWriteOff({ onDone: (result, onScreen) => { if (onScreen) close() } })
 */
export function useWriteOff(options: {
  onDone: (result: WriteOff, onScreen: boolean) => void
  initialReason?: WriteOffReason | null
}) {
  const onScreen = useOnScreen()
  const notify = useShowToast()
  /** Sent, with no answer that settles it. */
  const [waiting, setWaiting] = useState<CreateWriteOffRequest | null>(null)
  const [choice, setChoice] = useState<WriteOffChoice>({
    reason: options.initialReason ?? null,
    note: "",
  })
  const [tried, setTried] = useState(false)
  const create = useCreateWriteOff({
    mutationConfig: {
      onSuccess: (result) => {
        setWaiting(null)
        options.onDone(result, onScreen.current)
      },
      onError: (error, sent) => {
        const retry = waiting !== null
        // A 4xx (a unit already sold…) recorded nothing.
        setWaiting(mayBeRecorded(error, retry) ? sent : null)
        const notice = onScreen.current
          ? null
          : leftWriteOffNotice(error, retry)
        if (notice) notify(notice)
      },
    },
  })
  const problems = tried ? writeOffProblems(choice) : {}
  const confirm = (storeId: string, unitCodes: string[]) => {
    setTried(true)
    const request = waiting ?? writeOffRequest(choice, storeId, unitCodes)
    if (request) create.mutate(request)
  }
  return {
    choice,
    setChoice,
    problems,
    confirm,
    mutation: create,
    /** One was sent and may have been recorded: only it can go again. */
    uncertain: waiting !== null,
  }
}

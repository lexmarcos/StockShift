import { useState } from "react"

import type { WriteOff } from "@/types/api"

import { useCreateWriteOff } from "../api/create-write-off"
import { outcomeUnknown } from "../utils/describe-inventory-error"
import { randomUuid } from "../utils/random-uuid"
import {
  writeOffProblems,
  type WriteOffChoice,
} from "../utils/write-off-reasons"

/**
 * A write-off being prepared: reason and note, their problems after a
 * first try, and `confirm`. A retry after a lost answer reuses the
 * idempotency key, so units can't be taken out twice.
 *
 * @example const writeOff = useWriteOff({ onDone: close })
 */
export function useWriteOff(options: { onDone: (result: WriteOff) => void }) {
  const [key, setKey] = useState(randomUuid)
  const [choice, setChoice] = useState<WriteOffChoice>({
    reason: null,
    note: "",
  })
  const [tried, setTried] = useState(false)
  const create = useCreateWriteOff({
    mutationConfig: {
      // Recorded: the next write-off from this screen is a new request.
      onSuccess: (result) => {
        setKey(randomUuid())
        options.onDone(result)
      },
    },
  })
  const problems = tried ? writeOffProblems(choice) : {}
  const confirm = (storeId: string, unitCodes: string[]) => {
    setTried(true)
    const { reason } = choice
    if (reason === null || Object.keys(writeOffProblems(choice)).length > 0)
      return
    const note = choice.note.trim()
    create.mutate(
      {
        idempotency_key: key,
        store_id: storeId,
        unit_codes: unitCodes,
        reason,
        note: note === "" ? null : note,
      },
      {
        // Same rule as entries: an unknown outcome keeps the key for the
        // retry; a 4xx (a unit already sold…) recorded nothing.
        onError: (error) => {
          if (!outcomeUnknown(error)) setKey(randomUuid())
        },
      }
    )
  }
  return { choice, setChoice, problems, confirm, mutation: create }
}

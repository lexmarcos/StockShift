import { api } from "@/lib/api-client"
import { OtherRecordAnswered } from "@/lib/sent-request"
import type { Entry, CreateEntryRequest } from "@/types/api"

import { entryMadeBy } from "../utils/entry-sending"
import { entrySchema } from "./schemas"

/**
 * `POST /stock/entries`. The same request again answers 200 with the entry
 * already recorded, so a retry after a lost answer never duplicates units;
 * another request with its key is a 409 (`earlierRecordId`). An API from
 * before that rule answered with the other entry: `OtherRecordAnswered`, or
 * she would hear this one was recorded.
 *
 * @example const entry = await createEntry(entryRequest(draft))
 */
export async function createEntry(request: CreateEntryRequest): Promise<Entry> {
  const entry = await api.postFor("/stock/entries", request, entrySchema)
  if (!entryMadeBy(request, entry))
    throw new OtherRecordAnswered("entry", entry.id)
  return entry
}

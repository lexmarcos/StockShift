import { useRef, useState } from "react"

import type { VariantRef } from "@/types/api"

import type { CatalogLookup } from "../catalog-lookup"
import type { EntryDraft } from "../utils/entry-draft"
import { addFoundCode, recordMiss } from "../utils/entry-missed-codes"

/** The last code looked up, for the verdict under the camera. */
export type LastEntryRead =
  | { kind: "found"; code: string; variant: VariantRef }
  | { kind: "unknown"; code: string }
  | { kind: "failed"; code: string; error: unknown }

/**
 * Scanning an entry with the camera open: each code is looked up in the
 * catalog, one at a time and in the order read. A known product counts one
 * more unit; a code no product has, or a lookup without an answer, is kept
 * in the draft with its reads (`recordMiss`) and scanning goes on, so a
 * read behind it is never dropped. Every write is an updater on the
 * current draft: a lookup that ends after the camera closed still lands.
 *
 * @example const scans = useEntryScans({ catalog, change, newLine }); <BarcodeScanner onDetected={({ value }) => scans.read(value)} />
 */
export function useEntryScans(options: {
  catalog: CatalogLookup
  change: (edit: (draft: EntryDraft) => EntryDraft) => void
  /**
   * A new line's id and starting cost for `variantId`, made just before
   * the change that may add it (a variant already listed only counts).
   */
  newLine: (variantId: string) => { id: string; cost?: string }
}) {
  const queue = useRef<Promise<void>>(Promise.resolve())
  const [last, setLast] = useState<LastEntryRead | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set())
  const { catalog, change, newLine } = options
  const lookUp = async (code: string, newReads: number) => {
    try {
      const variant = await catalog.findBarcode(code)
      if (variant) {
        const line = newLine(variant.id)
        change((d) => addFoundCode(d, variant, code, newReads, line))
        return setLast({ kind: "found", code, variant })
      }
      change((d) => recordMiss(d, code, { lookupFailed: false, newReads }))
      setLast({ kind: "unknown", code })
    } catch (error) {
      change((d) => recordMiss(d, code, { lookupFailed: true, newReads }))
      setLast({ kind: "failed", code, error })
    }
  }
  const enqueue = (code: string, newReads: number) => {
    queue.current = queue.current.then(() => lookUp(code, newReads))
  }
  const retry = (code: string) => {
    if (retrying.has(code)) return
    setRetrying((codes) => new Set(codes).add(code))
    enqueue(code, 0)
    queue.current = queue.current.then(() =>
      setRetrying((codes) => new Set([...codes].filter((c) => c !== code)))
    )
  }
  return {
    /** A code the scanner read (or she typed). */
    read: (code: string) => enqueue(code, 1),
    /** "Buscar de novo" for a code whose lookup got no answer. */
    retry,
    /** Codes whose "Buscar de novo" is under way. */
    retrying,
    last,
  }
}

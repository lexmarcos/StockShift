import { hashKey } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"

// A draft that is sent with an idempotency key (a sale, an entry, a
// transfer, a customer's payment), kept on the device so that what was sent
// is known even after a reload or once its screen is gone.

/** Where a draft is kept; the same object on every render (`useMemo`). */
export type DraftShelf<Draft> = {
  /** Null when there's none, or it doesn't parse. */
  read: () => Draft | null
  /** The saved one, or a new one (with a new key). */
  load: () => Draft
  write: (draft: Draft) => void
}

export type ChangeDraft<Draft> = (edit: (draft: Draft) => Draft) => void

/**
 * Changes the saved draft only while `key` is still its key; answers with
 * the draft as it is now, or null when what it was about is no longer here.
 */
export type SettleDraft<Draft> = (
  key: string,
  edit: (draft: Draft) => Draft
) => Draft | null

const SETTLED = "stockshift:draft-settled"

/** Tells this page's other holders to look again (`storage` only reaches other tabs). */
export function announceSaved(): void {
  window.dispatchEvent(new Event(SETTLED))
}

/** Whether two drafts say the same, whatever order their fields came in. */
function sameDraft(a: object, b: object): boolean {
  return hashKey([a]) === hashKey([b])
}

/**
 * The draft on `shelf`; `start` makes the one the screen opens on (an empty
 * one goes to the store she is in). Each change is saved before `change` returns,
 * not after the next render: what is about to be sent must be on the device
 * before the request goes out.
 *
 * `settle` is for an answer that may come once this screen is gone, and
 * another one or another tab went on: it edits what is on the device, not
 * what this screen last showed, and nothing once the draft it was about was
 * finished. Coming back on screen, a draft saved elsewhere is taken.
 *
 * @example const { draft, change, settle } = useSavedDraft(shelf, (d) => startEntryIn(d, currentStoreId))
 */
export function useSavedDraft<Draft extends { idempotencyKey: string }>(
  shelf: DraftShelf<Draft>,
  start: (draft: Draft) => Draft
) {
  const [draft, setDraft] = useState(() => start(shelf.load()))
  const latest = useRef(draft)
  const show = useCallback((next: Draft) => {
    latest.current = next
    setDraft(next)
  }, [])
  const change: ChangeDraft<Draft> = useCallback(
    (edit) => {
      const next = edit(latest.current)
      shelf.write(next)
      show(next)
    },
    [shelf, show]
  )
  const settle: SettleDraft<Draft> = useCallback(
    (key, edit) => {
      const saved = shelf.read() ?? latest.current
      if (saved.idempotencyKey !== key) return null
      const next = edit(saved)
      shelf.write(next)
      show(next)
      announceSaved()
      return next
    },
    [shelf, show]
  )
  useSavedElsewhere(() => {
    const saved = shelf.read()
    // What this screen saved itself stays as she left it.
    if (!saved || sameDraft(saved, latest.current)) return
    // An empty one may still name the store she was in before switching.
    const next = start(saved)
    if (!sameDraft(next, latest.current)) show(next)
  })
  return { draft, change, settle }
}

/**
 * Calls `adopt` when this page is back on screen, or another tab or an
 * answer saved something.
 *
 * @example useSavedElsewhere(() => setDraft(shelf.read()))
 */
export function useSavedElsewhere(adopt: () => void): void {
  const run = useRef(adopt)
  useEffect(() => {
    run.current = adopt
  })
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") run.current()
    }
    document.addEventListener("visibilitychange", check)
    window.addEventListener("storage", check)
    window.addEventListener(SETTLED, check)
    return () => {
      document.removeEventListener("visibilitychange", check)
      window.removeEventListener("storage", check)
      window.removeEventListener(SETTLED, check)
    }
  }, [])
}

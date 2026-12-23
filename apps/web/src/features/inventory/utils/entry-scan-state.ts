import type { EntryDraft } from "./entry-draft"

// Router state that opens the entry's scanner as the page opens: "start"
// from a "Dar entrada" button (only on an empty entry: one with lines is
// half-done, and she came back to it, not to scan), "resume" after a
// product registered from under the camera ("Cadastrar agora": she was
// scanning a box and goes on). The route reads it once and clears it, so a
// reload doesn't reopen the camera.

export type EntryScanOnOpen = "start" | "resume"

export const START_SCANNING_STATE = { entryScan: "start" } as const
export const RESUME_SCANNING_STATE = { entryScan: "resume" } as const

/**
 * What the router state asks of the entry's scanner, null for nothing.
 *
 * @example entryScanOnOpen(location.state) // "start" after "Dar entrada"
 */
export function entryScanOnOpen(state: unknown): EntryScanOnOpen | null {
  if (typeof state !== "object" || state === null || !("entryScan" in state))
    return null
  const asked = state.entryScan
  return asked === "start" || asked === "resume" ? asked : null
}

/**
 * Whether the scanner opens with the page: never on a draft awaiting
 * "Tentar de novo" (nothing can be added); "start" only on an empty draft
 * (no lines, no codes waiting in "Sem cadastro").
 *
 * @example opensScannerOnOpen("start", newEntryDraft()) // true
 */
export function opensScannerOnOpen(
  asked: EntryScanOnOpen | null,
  draft: Pick<EntryDraft, "items" | "missedCodes" | "uncertain">
): boolean {
  if (asked === null || draft.uncertain) return false
  if (asked === "resume") return true
  return draft.items.length === 0 && draft.missedCodes.length === 0
}

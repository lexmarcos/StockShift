// A read means two things to her: the camera got it, and the screen took
// it. Only the screen knows the second, so each one answers every read; the
// scanner shows and buzzes a refusal apart from an acceptance (2026-12-27:
// an already sold label showed the same big check as a good one).

/** Whether the screen took the code it was given. */
export type ReadVerdict = "accepted" | "refused"

/** The verdict and what the screen says about it, for `ScanTally`. */
export type ReadOutcome = { verdict: ReadVerdict; text: string }

/** @example accepted("Kaiak · R$ 69,90") */
export function accepted(text: string): ReadOutcome {
  return { verdict: "accepted", text }
}

/** @example refused("Esta etiqueta não é do StockShift.") */
export function refused(text: string): ReadOutcome {
  return { verdict: "refused", text }
}

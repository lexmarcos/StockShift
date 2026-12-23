import { describe, expect, it } from "vitest"

import { newEntryDraft } from "./entry-draft"
import {
  entryScanOnOpen,
  opensScannerOnOpen,
  RESUME_SCANNING_STATE,
  START_SCANNING_STATE,
} from "./entry-scan-state"

const empty = newEntryDraft(() => "k1")
const withLine = {
  ...empty,
  items: [
    {
      id: "l1",
      variant: {
        id: "v1",
        label: null,
        product: { id: "p1", name: "Ekos", brand: null },
      },
      lotCode: "",
      expiry: "",
      quantity: 1,
      cost: "",
    },
  ],
}
const withMissed = {
  ...empty,
  missedCodes: [{ code: "4006381333931", reads: 1, lookupFailed: false }],
}

describe("the entry's scanner opening with the page", () => {
  it("reads only its own router state", () => {
    expect(entryScanOnOpen(START_SCANNING_STATE)).toBe("start")
    expect(entryScanOnOpen(RESUME_SCANNING_STATE)).toBe("resume")
    expect(entryScanOnOpen({ entryScan: "later" })).toBeNull()
    expect(entryScanOnOpen({ printNow: true })).toBeNull()
    expect(entryScanOnOpen(null)).toBeNull()
  })

  it("starts only on an empty entry", () => {
    expect(opensScannerOnOpen("start", empty)).toBe(true)
    expect(opensScannerOnOpen("start", withLine)).toBe(false)
    expect(opensScannerOnOpen("start", withMissed)).toBe(false)
    expect(opensScannerOnOpen(null, empty)).toBe(false)
  })

  it("resumes on an entry with lines, never on one awaiting “Tentar de novo”", () => {
    expect(opensScannerOnOpen("resume", withLine)).toBe(true)
    expect(opensScannerOnOpen("resume", { ...withLine, uncertain: true })).toBe(
      false
    )
    expect(opensScannerOnOpen("start", { ...empty, uncertain: true })).toBe(
      false
    )
  })
})

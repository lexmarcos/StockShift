import { describe, expect, it } from "vitest"

import type { VariantRef } from "@/types/api"

import {
  addUnits,
  entryIsFullFor,
  MAX_ENTRY_ITEMS,
  MAX_ITEM_QUANTITY,
  newEntryDraft,
  updateItem,
  variantUnits,
  type EntryDraft,
} from "./entry-draft"
import {
  addFoundCode,
  addRegisteredVariant,
  forgetMissedCode,
  missedReads,
  recordMiss,
} from "./entry-missed-codes"

const KAIAK: VariantRef = {
  id: "v-kaiak",
  label: "25 ml",
  product: { id: "p-kaiak", name: "Kaiak", brand: null },
}
const EKOS: VariantRef = {
  id: "v-ekos",
  label: null,
  product: { id: "p-ekos", name: "Ekos", brand: null },
}
const UNKNOWN = "4006381333931"
const UPC = "036000291452"

const empty: EntryDraft = newEntryDraft(() => "k1")
const read = { lookupFailed: false, newReads: 1 }

/** 100 lines of Kaiak (lots), the API's limit. */
function fullOfKaiak(): EntryDraft {
  const [line] = addUnits(empty, KAIAK, 1, { id: "l" }).items
  if (!line) throw new Error("addUnits gave no line for an empty draft")
  const items = Array.from({ length: MAX_ENTRY_ITEMS }, (_, i) => ({
    ...line,
    id: `l${i}`,
  }))
  return { ...empty, items }
}

describe("codes without a product", () => {
  it("counts each read of a code, a UPC-A and its EAN-13 spelling as one", () => {
    let draft = recordMiss(empty, UNKNOWN, read)
    draft = recordMiss(draft, UNKNOWN, read)
    draft = recordMiss(draft, UPC, read)
    draft = recordMiss(draft, `0${UPC}`, read)
    expect(draft.missedCodes).toEqual([
      { code: UNKNOWN, reads: 2, lookupFailed: false },
      { code: UPC, reads: 2, lookupFailed: false },
    ])
    expect(missedReads(draft, `0${UPC}`)).toBe(2)
  })

  it("keeps a lookup without an answer apart, and a search again adds no read", () => {
    let draft = recordMiss(empty, UNKNOWN, { lookupFailed: true, newReads: 1 })
    expect(draft.missedCodes[0]).toMatchObject({ reads: 1, lookupFailed: true })
    draft = recordMiss(draft, UNKNOWN, { lookupFailed: false, newReads: 0 })
    expect(draft.missedCodes).toEqual([
      { code: UNKNOWN, reads: 1, lookupFailed: false },
    ])
  })

  it("forgets a code she set aside", () => {
    const draft = recordMiss(recordMiss(empty, UNKNOWN, read), UPC, read)
    expect(
      forgetMissedCode(draft, UNKNOWN).missedCodes.map((m) => m.code)
    ).toEqual([UPC])
  })
})

describe("a code found later", () => {
  it("brings every earlier read into the line and leaves the list", () => {
    let draft = recordMiss(empty, UNKNOWN, { lookupFailed: true, newReads: 1 })
    draft = recordMiss(draft, UNKNOWN, { lookupFailed: true, newReads: 1 })
    draft = addFoundCode(draft, KAIAK, UNKNOWN, 1, { id: "l1" })
    expect(variantUnits(draft, KAIAK.id)).toBe(3)
    expect(draft.missedCodes).toEqual([])
  })

  it("adds nothing when asked again with no reads left", () => {
    const draft = addFoundCode(empty, KAIAK, UNKNOWN, 0, { id: "l1" })
    expect(draft.items).toEqual([])
  })

  it("keeps the reads when the entry is full", () => {
    const full = recordMiss(fullOfKaiak(), UNKNOWN, read)
    expect(entryIsFullFor(full, EKOS.id)).toBe(true)
    expect(entryIsFullFor(full, KAIAK.id)).toBe(false)
    const after = addFoundCode(full, EKOS, UNKNOWN, 1, { id: "x" })
    expect(after).toBe(full)
  })

  it("never counts past 500 units on a line", () => {
    let draft = addUnits(empty, KAIAK, 1, { id: "l1" })
    draft = updateItem(draft, "l1", { quantity: MAX_ITEM_QUANTITY - 1 })
    draft = recordMiss(draft, UNKNOWN, read)
    draft = addFoundCode(draft, KAIAK, UNKNOWN, 1, { id: "l2" })
    expect(draft.items).toHaveLength(1)
    expect(draft.items[0]?.quantity).toBe(MAX_ITEM_QUANTITY)
  })
})

describe("a product registered from the entry", () => {
  it("comes back with the reads of its code, once", () => {
    let draft = recordMiss(empty, UNKNOWN, read)
    draft = recordMiss(draft, UNKNOWN, read)
    draft = addRegisteredVariant(draft, KAIAK, UNKNOWN, { id: "l1" })
    expect(draft.items.map((i) => [i.variant.id, i.quantity])).toEqual([
      [KAIAK.id, 2],
    ])
    expect(draft.missedCodes).toEqual([])
    expect(addRegisteredVariant(draft, KAIAK, UNKNOWN, { id: "l2" })).toBe(
      draft
    )
  })

  it("comes back with one unit from the search, once", () => {
    const draft = addRegisteredVariant(empty, EKOS, null, { id: "l1" })
    expect(draft.items.map((i) => [i.variant.id, i.quantity])).toEqual([
      [EKOS.id, 1],
    ])
    expect(addRegisteredVariant(draft, EKOS, null, { id: "l2" })).toBe(draft)
  })

  it("never touches a draft awaiting “Tentar de novo”", () => {
    const locked = { ...recordMiss(empty, UNKNOWN, read), uncertain: true }
    expect(addRegisteredVariant(locked, KAIAK, UNKNOWN, { id: "l1" })).toBe(
      locked
    )
  })
})

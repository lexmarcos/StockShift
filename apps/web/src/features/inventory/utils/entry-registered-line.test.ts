import { describe, expect, it } from "vitest"

import { MemoryStorage } from "@/testing/memory-storage"
import type { VariantRef } from "@/types/api"

import {
  addUnits,
  loadEntryDraft,
  MAX_ENTRY_ITEMS,
  newEntryDraft,
  saveEntryDraft,
  type EntryDraft,
} from "./entry-draft"
import {
  addRegisteredToSavedEntry,
  addRegisteredVariant,
  recordMiss,
  type RegisteredLineValues,
} from "./entry-missed-codes"

const BATOM: VariantRef = {
  id: "v-batom",
  label: null,
  product: { id: "p-batom", name: "Batom Matte", brand: null },
}
const CODE = "4006381333931"
const VALUES: RegisteredLineValues = {
  quantity: 2,
  cost: "24,90",
  expiry: "03/28",
  lotCode: "L42",
}
const empty: EntryDraft = newEntryDraft(() => "k1")
const read = { lookupFailed: false, newReads: 1 }

function line(draft: EntryDraft) {
  return draft.items.map(({ variant, quantity, cost, expiry, lotCode }) => ({
    variant: variant.id,
    quantity,
    cost,
    expiry,
    lotCode,
  }))
}

describe("a line from “Produto novo”", () => {
  it("takes the page's values and takes the code out of “Sem cadastro”", () => {
    let draft = recordMiss(empty, CODE, read)
    draft = recordMiss(draft, CODE, read)
    draft = addRegisteredVariant(draft, BATOM, CODE, {
      id: "l1",
      values: VALUES,
    })
    expect(line(draft)).toEqual([{ variant: BATOM.id, ...VALUES }])
    expect(draft.missedCodes).toEqual([])
  })

  it("keeps a line the variant already has when asked again", () => {
    const first = addRegisteredVariant(empty, BATOM, null, {
      id: "l1",
      values: VALUES,
    })
    const again = addRegisteredVariant(first, BATOM, null, {
      id: "l2",
      values: { ...VALUES, quantity: 5 },
    })
    expect(line(again)).toEqual([{ variant: BATOM.id, ...VALUES }])
  })

  it("never touches a draft awaiting “Tentar de novo”, nor a full one", () => {
    const locked = { ...empty, uncertain: true }
    expect(
      addRegisteredVariant(locked, BATOM, null, { id: "l1", values: VALUES })
    ).toBe(locked)
    let full = empty
    for (let n = 0; n < MAX_ENTRY_ITEMS; n += 1)
      full = addUnits(full, { ...BATOM, id: `v-${n}` }, 1, { id: `l-${n}` })
    full = recordMiss(full, CODE, read)
    const after = addRegisteredVariant(full, BATOM, CODE, {
      id: "l1",
      values: VALUES,
    })
    expect(after).toBe(full)
    expect(after.missedCodes).toHaveLength(1)
  })
})

describe("bringing a registered product into the saved entry", () => {
  it("says what it did, and adds once", () => {
    const storage = new MemoryStorage()
    expect(addRegisteredToSavedEntry(storage, "u1", BATOM, null, VALUES)).toBe(
      "added"
    )
    expect(addRegisteredToSavedEntry(storage, "u1", BATOM, null, VALUES)).toBe(
      "present"
    )
    expect(line(loadEntryDraft(storage, "u1"))).toEqual([
      { variant: BATOM.id, ...VALUES },
    ])
  })

  it("leaves a draft awaiting “Tentar de novo” as it was", () => {
    const storage = new MemoryStorage()
    saveEntryDraft(storage, "u1", { ...empty, uncertain: true })
    expect(addRegisteredToSavedEntry(storage, "u1", BATOM, null)).toBe("locked")
    expect(loadEntryDraft(storage, "u1").items).toEqual([])
  })

  it("starts with one unit without values, as from the Produtos tab", () => {
    const storage = new MemoryStorage()
    addRegisteredToSavedEntry(storage, "u1", BATOM, null)
    expect(line(loadEntryDraft(storage, "u1"))).toEqual([
      { variant: BATOM.id, quantity: 1, cost: "", expiry: "", lotCode: "" },
    ])
  })
})

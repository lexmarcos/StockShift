import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"
import type { Entry, VariantRef } from "@/types/api"

import {
  addVariant,
  editEntry,
  newEntryDraft,
  type DraftItem,
  type EntryDraft,
} from "./entry-draft"
import { addFoundCode } from "./entry-missed-codes"
import { entryRequest } from "./entry-request"
import {
  afterEntryFailure,
  askingEntry,
  entryMadeBy,
  keepRepeated,
  repeatedUnits,
  withoutRecorded,
} from "./entry-sending"

function variant(id: string): VariantRef {
  return { id, label: null, product: { id: `p-${id}`, name: id } }
}

function item(
  id: string,
  variantId: string,
  quantity: number,
  values: Partial<DraftItem> = {}
): DraftItem {
  return {
    id,
    variant: variant(variantId),
    lotCode: "",
    expiry: "",
    quantity,
    cost: "10,00",
    ...values,
  }
}

function draftOf(...items: DraftItem[]): EntryDraft {
  return { ...newEntryDraft(() => "key-1"), storeId: "s-1", items }
}

function recorded(
  ...lines: Array<[string, number, string | null, string | null]>
): Entry {
  return {
    id: "e-1",
    kind: "purchase",
    store: { id: "s-1", name: "Natal" },
    created_at: "2026-12-27T12:00:00Z",
    created_by: { id: "u-1", display_name: "Ana" },
    note: null,
    items: lines.map(([variantId, quantity, code, expiresOn]) => ({
      variant: variant(variantId),
      lot: { id: `l-${variantId}-${code}`, code, expires_on: expiresOn },
      quantity,
      unit_cost_cents: 1000,
      unit_codes: [],
    })),
  }
}

const KEY_MADE = new ApiError(
  409,
  "idempotency key key-1 was already used by another request, which made entry e-1",
  null
)

/** The draft after its key turned out to have made `earlier`. */
function after(draft: EntryDraft, earlier: Entry | null): EntryDraft {
  const failure = { error: KEY_MADE, retry: false, earlier }
  return afterEntryFailure(askingEntry(draft), failure, () => "key-2")
}

function left(draft: EntryDraft): Array<[string, number]> {
  return draft.items.map((each) => [each.id, each.quantity])
}

describe("an entry's draft after its answer", () => {
  it("stays locked on its key while the entry may exist, else goes free with a new one", () => {
    const sent = askingEntry(draftOf(item("a", "kaiak", 2)))
    const lost = { error: new NetworkError("/x", null), retry: false }
    expect(afterEntryFailure(sent, { ...lost, earlier: null })).toBe(sent)
    const out = { error: new ApiError(401, "x", null), earlier: null }
    expect(afterEntryFailure(sent, { ...out, retry: true })).toBe(sent)
    expect(
      afterEntryFailure(sent, { ...out, retry: false }, () => "key-2")
    ).toMatchObject({ uncertain: false, idempotencyKey: "key-2" })
  })

  it("keeps every line when the key had made another entry: only she takes them off", () => {
    const draft = draftOf(item("a", "kaiak", 5), item("b", "sab", 1))
    const free = after(draft, recorded(["kaiak", 3, null, null]))
    expect(free).toMatchObject({ uncertain: false, idempotencyKey: "key-2" })
    expect(left(free)).toEqual([
      ["a", 5],
      ["b", 1],
    ])
    expect(
      repeatedUnits(free).map(({ item: { id }, units }) => [id, units])
    ).toEqual([["a", 3]])

    const others = keepRepeated(free)
    expect(left(others)).toEqual(left(free))
    expect(repeatedUnits(others)).toEqual([])
    const same = withoutRecorded(free)
    expect(left(same)).toEqual([
      ["a", 2],
      ["b", 1],
    ])
    expect(repeatedUnits(same)).toEqual([])
    expect(same.earlier).toMatchObject({ entryId: "e-1", units: 3 })
  })

  it("takes the units off their own lot first, then the others, never below what is here", () => {
    const draft = draftOf(
      item("old", "kaiak", 2),
      item("lot", "kaiak", 2, { lotCode: " KA1 ", expiry: "03/28" }),
      item("sab", "sab", 1)
    )
    const three = after(draft, recorded(["kaiak", 3, "KA1", "2028-03-31"]))
    expect(left(withoutRecorded(three))).toEqual([
      ["old", 1],
      ["sab", 1],
    ])
    const many = after(draft, recorded(["kaiak", 9, null, null]))
    expect(repeatedUnits(many).map(({ units }) => units)).toEqual([4])
    expect(left(withoutRecorded(many))).toEqual([["sab", 1]])
  })

  it("asks nothing about an entry it couldn't read, and says so", () => {
    const free = after(draftOf(item("a", "kaiak", 2)), null)
    expect(free.earlier).toEqual({ entryId: "e-1", units: null, lines: [] })
    expect(repeatedUnits(free)).toEqual([])
  })
})

describe("what comes late to an entry on its way", () => {
  it("never changes what was sent; a read waits for the next entry", () => {
    const sent = askingEntry(draftOf(item("a", "kaiak", 2)))
    const line = { id: "n" }
    expect(
      editEntry(sent, (d) => addVariant(d, variant("sab"), line)).items
    ).toEqual(sent.items)
    const read = editEntry(sent, (d) =>
      addFoundCode(d, variant("kaiak"), "7891000315507", 1, line)
    )
    expect(read.items).toEqual(sent.items)
    expect(read.missedCodes).toEqual([
      { code: "7891000315507", reads: 1, lookupFailed: true },
    ])
  })
})

describe("whether an entry is the one asked for", () => {
  const request = entryRequest(
    draftOf(item("a", "kaiak", 2, { lotCode: " KA1 ", expiry: "03/28" }))
  )
  const same = recorded(["kaiak", 2, "KA1", "2028-03-31"])

  it("is the same with a hidden cost, and another when any fact differs", () => {
    expect(entryMadeBy(request, same)).toBe(true)
    const [only] = same.items
    if (!only) throw new Error("no line")
    const withLine = (change: Partial<typeof only>): Entry => ({
      ...same,
      items: [{ ...only, ...change }],
    })
    expect(entryMadeBy(request, withLine({ unit_cost_cents: null }))).toBe(true)
    const others: Entry[] = [
      withLine({ unit_cost_cents: 999 }),
      withLine({ quantity: 3 }),
      withLine({ variant: variant("sab") }),
      withLine({ lot: { ...only.lot, code: null } }),
      withLine({ lot: { ...only.lot, expires_on: null } }),
      { ...same, kind: "opening" },
      { ...same, store: { id: "s-2", name: "Janduís" } },
      { ...same, items: [only, only] },
      { ...same, items: [] },
    ]
    for (const other of others) expect(entryMadeBy(request, other)).toBe(false)
  })
})

import { describe, expect, it } from "vitest"

import type { KeyValueStorage } from "@/lib/device-storage"
import type { VariantRef } from "@/types/api"

import {
  addLotLine,
  addVariant,
  clearEntryDraft,
  draftUnitCount,
  entryDraftKey,
  loadEntryDraft,
  MAX_ITEM_QUANTITY,
  newEntryDraft,
  removeItem,
  saveEntryDraft,
  updateItem,
  type EntryDraft,
} from "./entry-draft"

/** A Map behind the Storage interface; `broken` throws like a blocked storage. */
class MemoryStorage implements KeyValueStorage {
  readonly values = new Map<string, string>()
  broken = false
  getItem(key: string): string | null {
    if (this.broken) throw new Error("SecurityError")
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    if (this.broken) throw new Error("QuotaExceededError")
    this.values.set(key, value)
  }
  removeItem(key: string): void {
    this.values.delete(key)
  }
}

const KAIAK: VariantRef = {
  id: "v-kaiak",
  label: "100 ml",
  product: {
    id: "p-kaiak",
    name: "Kaiak",
    brand: { id: "b1", name: "Natura" },
  },
}
const EKOS: VariantRef = {
  id: "v-ekos",
  label: null,
  product: { id: "p-ekos", name: "Ekos", brand: null },
}

function keys(...values: string[]): () => string {
  const queue = [...values]
  return () => queue.shift() ?? "out-of-keys"
}

describe("draft persistence", () => {
  it("starts a new draft with a new key when nothing is saved", () => {
    const storage = new MemoryStorage()
    expect(loadEntryDraft(storage, "u1", keys("k1"))).toEqual({
      idempotencyKey: "k1",
      storeId: null,
      kind: "purchase",
      items: [],
      missedCodes: [],
      uncertain: false,
    })
  })

  it("keeps the kind, and reads a draft saved before it as a purchase", () => {
    const storage = new MemoryStorage()
    const opening: EntryDraft = {
      ...addVariant(newEntryDraft(keys("k1")), KAIAK, { id: "l1" }),
      kind: "opening",
    }
    saveEntryDraft(storage, "u1", opening)
    expect(loadEntryDraft(storage, "u1")).toEqual(opening)

    storage.values.set(
      entryDraftKey("u1"),
      // JSON leaves undefined out: the draft as an older version saved it.
      JSON.stringify({ ...opening, kind: undefined })
    )
    expect(loadEntryDraft(storage, "u1")).toEqual({
      ...opening,
      kind: "purchase",
    })
  })

  it("reads a full date saved before month/year as its month", () => {
    const storage = new MemoryStorage()
    const draft = addVariant(newEntryDraft(keys("k1")), KAIAK, { id: "l1" })
    const before = {
      ...draft,
      items: draft.items.map((item) => ({
        ...item,
        // JSON leaves undefined out: the item as an older draft saved it.
        expiry: undefined,
        expiresOn: "2028-02-15",
      })),
    }
    storage.values.set(entryDraftKey("u1"), JSON.stringify(before))

    const [item] = loadEntryDraft(storage, "u1", keys("k2")).items
    expect(item?.expiry).toBe("02/28")
    expect(item).not.toHaveProperty("expiresOn")
  })

  it("still reads a draft saved before codes without a product were kept", () => {
    const storage = new MemoryStorage()
    const { missedCodes: _, ...before } = addVariant(
      { ...newEntryDraft(keys("k1")), storeId: "s1" },
      KAIAK,
      { id: "l1", cost: "39,90" }
    )
    storage.values.set(entryDraftKey("u1"), JSON.stringify(before))

    const loaded = loadEntryDraft(storage, "u1", keys("k2"))
    expect(loaded.idempotencyKey).toBe("k1")
    expect(loaded.items).toHaveLength(1)
    expect(loaded.missedCodes).toEqual([])
  })

  it("gives back the saved draft, key included, after a reload", () => {
    const storage = new MemoryStorage()
    const draft = addVariant(
      { ...newEntryDraft(keys("k1")), storeId: "s1" },
      KAIAK,
      { id: "l1", cost: "39,90" }
    )
    saveEntryDraft(storage, "u1", draft)

    expect(loadEntryDraft(storage, "u1", keys("k2"))).toEqual(draft)
  })

  it("keeps each person's draft apart on a shared phone", () => {
    const storage = new MemoryStorage()
    saveEntryDraft(storage, "u1", newEntryDraft(keys("k1")))
    expect(loadEntryDraft(storage, "u2", keys("k2")).idempotencyKey).toBe("k2")
    expect(entryDraftKey("u1")).not.toBe(entryDraftKey("u2"))
  })

  it("starts over (new key) after the entry was recorded", () => {
    const storage = new MemoryStorage()
    saveEntryDraft(storage, "u1", newEntryDraft(keys("k1")))
    clearEntryDraft(storage, "u1")
    expect(loadEntryDraft(storage, "u1", keys("k2")).idempotencyKey).toBe("k2")
  })

  it("treats a damaged or outdated value as no draft", () => {
    const storage = new MemoryStorage()
    storage.values.set(entryDraftKey("u1"), "{not json")
    expect(loadEntryDraft(storage, "u1", keys("k2")).idempotencyKey).toBe("k2")
    storage.values.set(entryDraftKey("u1"), JSON.stringify({ items: "x" }))
    expect(loadEntryDraft(storage, "u1", keys("k3")).idempotencyKey).toBe("k3")
  })

  it("works without remembering when the storage is blocked", () => {
    const storage = new MemoryStorage()
    storage.broken = true
    expect(() =>
      saveEntryDraft(storage, "u1", newEntryDraft(keys("k1")))
    ).not.toThrow()
    expect(loadEntryDraft(storage, "u1", keys("k2")).idempotencyKey).toBe("k2")
  })
})

describe("draft edits", () => {
  const empty: EntryDraft = newEntryDraft(keys("k1"))

  it("adds a new variant with one unit and the remembered cost", () => {
    const draft = addVariant(empty, KAIAK, { id: "l1", cost: "39,90" })
    expect(draft.items).toEqual([
      {
        id: "l1",
        variant: KAIAK,
        lotCode: "",
        expiry: "",
        quantity: 1,
        cost: "39,90",
      },
    ])
  })

  it("counts a variant scanned again on its last line, up to 500", () => {
    let draft = addVariant(empty, KAIAK, { id: "l1" })
    draft = addVariant(draft, EKOS, { id: "l2" })
    draft = addVariant(draft, KAIAK, { id: "l3" })
    expect(draft.items.map((item) => [item.id, item.quantity])).toEqual([
      ["l1", 2],
      ["l2", 1],
    ])
    draft = updateItem(draft, "l1", { quantity: MAX_ITEM_QUANTITY })
    draft = addVariant(draft, KAIAK, { id: "l4" })
    expect(draft.items[0]?.quantity).toBe(MAX_ITEM_QUANTITY)
  })

  it("splits another lot of the same variant right below it", () => {
    let draft = addVariant(empty, KAIAK, { id: "l1", cost: "39,90" })
    draft = addVariant(draft, EKOS, { id: "l2" })
    draft = updateItem(draft, "l1", { lotCode: "A1", quantity: 4 })
    draft = addLotLine(draft, "l1", "l3")
    expect(draft.items.map((item) => item.id)).toEqual(["l1", "l3", "l2"])
    expect(draft.items[1]).toMatchObject({
      variant: KAIAK,
      lotCode: "",
      quantity: 1,
      cost: "39,90",
    })
    // The next scan of Kaiak counts on the newest lot line.
    draft = addVariant(draft, KAIAK, { id: "l4" })
    expect(draft.items[1]?.quantity).toBe(2)
  })

  it("removes a line and counts units across lines", () => {
    let draft = addVariant(empty, KAIAK, { id: "l1" })
    draft = addVariant(draft, EKOS, { id: "l2" })
    draft = updateItem(draft, "l2", { quantity: 6 })
    expect(draftUnitCount(draft)).toBe(7)
    expect(removeItem(draft, "l1").items.map((item) => item.id)).toEqual(["l2"])
  })
})

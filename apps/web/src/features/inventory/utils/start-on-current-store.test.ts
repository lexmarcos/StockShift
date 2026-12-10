import { describe, expect, it } from "vitest"

import type { VariantRef } from "@/types/api"

import { addVariant, newEntryDraft, startEntryIn } from "./entry-draft"
import {
  addTransferCode,
  newTransferDraft,
  startTransferFrom,
} from "./transfer-draft"

const KAIAK: VariantRef = {
  id: "v-kaiak-25",
  label: "25 ml",
  product: { id: "p-kaiak", name: "Kaiak", brand: null },
}

describe("startEntryIn", () => {
  it("puts an entry without lines in the current store", () => {
    const draft = { ...newEntryDraft(), storeId: "store-natal" }
    expect(startEntryIn(draft, "store-janduis").storeId).toBe("store-janduis")
  })

  it("keeps the store of an entry with lines, or awaiting a retry", () => {
    const typed = addVariant(
      { ...newEntryDraft(), storeId: "store-natal" },
      KAIAK,
      { id: "line-1" }
    )
    expect(startEntryIn(typed, "store-janduis").storeId).toBe("store-natal")
    const sent = { ...newEntryDraft(), storeId: "store-natal", uncertain: true }
    expect(startEntryIn(sent, "store-janduis").storeId).toBe("store-natal")
  })

  it("changes nothing without a current store", () => {
    const draft = { ...newEntryDraft(), storeId: "store-natal" }
    expect(startEntryIn(draft, null)).toBe(draft)
  })
})

describe("startTransferFrom", () => {
  it("leaves from the current store when nothing was read, never to it", () => {
    const draft = {
      ...newTransferDraft(),
      fromStoreId: "store-natal",
      toStoreId: "store-janduis",
    }
    const started = startTransferFrom(draft, "store-janduis")
    expect(started.fromStoreId).toBe("store-janduis")
    expect(started.toStoreId).toBeNull()
  })

  it("keeps the origin of a transfer with units, or awaiting a retry", () => {
    const read = addTransferCode(
      { ...newTransferDraft(), fromStoreId: "store-natal" },
      "7K3QX9M"
    )
    expect(startTransferFrom(read, "store-janduis").fromStoreId).toBe(
      "store-natal"
    )
    const sent = {
      ...newTransferDraft(),
      fromStoreId: "store-natal",
      uncertain: true,
    }
    expect(startTransferFrom(sent, "store-janduis").fromStoreId).toBe(
      "store-natal"
    )
  })
})

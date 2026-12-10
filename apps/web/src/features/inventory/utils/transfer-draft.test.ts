import { describe, expect, it } from "vitest"

import {
  addTransferCode,
  chooseOrigin,
  clearTransferDraft,
  loadTransferDraft,
  MAX_TRANSFER_UNITS,
  newTransferDraft,
  removeTransferCode,
  saveTransferDraft,
  transferDraftKey,
} from "./transfer-draft"

class MemoryStorage {
  readonly values = new Map<string, string>()
  getItem = (key: string) => this.values.get(key) ?? null
  setItem = (key: string, value: string) => void this.values.set(key, value)
  removeItem = (key: string) => void this.values.delete(key)
}

const fixedKey = () => "key-1"

describe("transfer draft", () => {
  it("is born with its key and survives a reload", () => {
    const storage = new MemoryStorage()
    const draft = addTransferCode(newTransferDraft(fixedKey), "7K3QX9M")
    saveTransferDraft(storage, "u1", draft)

    expect(loadTransferDraft(storage, "u1", () => "other")).toEqual(draft)
    expect(loadTransferDraft(storage, "u2", () => "other").idempotencyKey).toBe(
      "other"
    )
  })

  it("starts over with a new key once cleared or unreadable", () => {
    const storage = new MemoryStorage()
    saveTransferDraft(storage, "u1", newTransferDraft(fixedKey))
    clearTransferDraft(storage, "u1")
    expect(loadTransferDraft(storage, "u1", () => "k2").idempotencyKey).toBe(
      "k2"
    )

    storage.setItem(transferDraftKey("u1"), "{broken")
    expect(loadTransferDraft(storage, "u1", () => "k3").idempotencyKey).toBe(
      "k3"
    )
  })

  it("counts a label once, and stops at 200", () => {
    let draft = addTransferCode(newTransferDraft(fixedKey), "A")
    draft = addTransferCode(draft, "A")
    expect(draft.codes).toEqual(["A"])
    for (let index = 0; index < MAX_TRANSFER_UNITS + 5; index += 1)
      draft = addTransferCode(draft, `C${index}`)
    expect(draft.codes).toHaveLength(MAX_TRANSFER_UNITS)
    expect(removeTransferCode(draft, "A").codes).not.toContain("A")
  })

  it("drops a destination equal to the new origin", () => {
    const draft = { ...newTransferDraft(fixedKey), toStoreId: "natal" }
    expect(chooseOrigin(draft, "natal")).toMatchObject({
      fromStoreId: "natal",
      toStoreId: null,
    })
    expect(chooseOrigin(draft, "janduis").toStoreId).toBe("natal")
  })
})

import { describe, expect, it } from "vitest"

import { emptyProductForm } from "@/features/catalog/utils/product-form"
import { MemoryStorage } from "@/testing/memory-storage"

import {
  clearRegistration,
  loadRegistration,
  saveRegistration,
  type SavedRegistration,
} from "./saved-registration"

const EAN = "0036000291452"
const UPC = "036000291452"

function registration(origin: SavedRegistration["origin"]): SavedRegistration {
  return {
    origin,
    values: { ...emptyProductForm(origin.code ?? ""), name: "Batom Matte" },
    line: { quantity: 2, cost: "24,90", expiry: "03/28", lotCode: "" },
    hadPhoto: true,
    productId: null,
  }
}

describe("a half-typed registration on the device", () => {
  it("comes back for the same code, in either spelling", () => {
    const storage = new MemoryStorage()
    const saved = registration({ code: EAN, name: "" })
    saveRegistration(storage, "u1", saved)
    expect(loadRegistration(storage, "u1", { code: UPC, name: "" })).toEqual(
      saved
    )
  })

  it("doesn't come back for another code, another name or another user", () => {
    const storage = new MemoryStorage()
    saveRegistration(storage, "u1", registration({ code: EAN, name: "" }))
    expect(
      loadRegistration(storage, "u1", { code: "4006381333931", name: "" })
    ).toBeNull()
    expect(loadRegistration(storage, "u2", { code: EAN, name: "" })).toBeNull()

    saveRegistration(storage, "u1", registration({ code: null, name: "batom" }))
    expect(
      loadRegistration(storage, "u1", { code: null, name: "perfume" })
    ).toBeNull()
    expect(
      loadRegistration(storage, "u1", { code: null, name: "batom" })
    ).not.toBeNull()
  })

  it("is gone once cleared, and a damaged value counts as nothing", () => {
    const storage = new MemoryStorage()
    saveRegistration(storage, "u1", registration({ code: EAN, name: "" }))
    clearRegistration(storage, "u1")
    expect(loadRegistration(storage, "u1", { code: EAN, name: "" })).toBeNull()
    storage.setItem("stockshift:entry-registration:u1", "{not json")
    expect(loadRegistration(storage, "u1", { code: EAN, name: "" })).toBeNull()
  })
})

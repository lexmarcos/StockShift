import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  inventoryErrorMessage,
  unitConflict,
  unitConflictWords,
} from "./describe-inventory-error"

// The details quoted here are FakeInventoryApi's (the contract's words).
// RECONCILE AT MERGE: quote apps/api's real details.
function apiError(status: number, detail: string): ApiError {
  return new ApiError(status, detail, null)
}

describe("unitConflict", () => {
  it("reads the unit and the reason from a write-off 409", () => {
    expect(unitConflict(apiError(409, "unit 7K3QX9A is already sold"))).toEqual(
      { code: "7K3QX9A", reason: "sold" }
    )
    expect(
      unitConflict(apiError(409, "unit 7K3QX9A is in another store"))
    ).toEqual({ code: "7K3QX9A", reason: "other-store" })
    expect(
      unitConflict(apiError(409, "unit 7K3QX9A is already written off"))
    ).toEqual({ code: "7K3QX9A", reason: "written-off" })
    expect(unitConflict(apiError(409, "unit 7K3QX9A is in transit"))).toEqual({
      code: "7K3QX9A",
      reason: "in-transit",
    })
  })

  it("is null for any other error", () => {
    expect(unitConflict(apiError(422, "unit 7K3QX9A is already sold"))).toBe(
      null
    )
    expect(unitConflict(apiError(409, "store s1 is archived"))).toBeNull()
    expect(unitConflict(new Error("boom"))).toBeNull()
  })

  it("words each reason in pt-BR", () => {
    expect(unitConflictWords("sold")).toBe("já vendida")
    expect(unitConflictWords("other-store")).toBe("está em outra loja")
    expect(unitConflictWords("written-off")).toBe("já baixada")
  })
})

describe("inventoryErrorMessage", () => {
  it("never says whether a 404 exists in another store", () => {
    expect(
      inventoryErrorMessage(apiError(404, "unit 7K3QX9A not found"))
    ).toMatch(/^Não encontrado/)
  })

  it("maps the contract's 409s and 422s", () => {
    expect(
      inventoryErrorMessage(apiError(409, "unit 7K3QX9A is already sold"))
    ).toBe(
      "A unidade 7K3QX9A não pode sair (já vendida). Tire-a da lista e tente de novo."
    )
    expect(
      inventoryErrorMessage(
        apiError(409, "store store-1 still has 3 units in stock")
      )
    ).toMatch(/ainda tem unidades em estoque/)
    expect(
      inventoryErrorMessage(
        apiError(409, "a store with this name already exists")
      )
    ).toBe("Já existe uma loja com esse nome.")
    expect(
      inventoryErrorMessage(
        apiError(422, 'unit code "7K3QX9B" has a wrong check character')
      )
    ).toMatch(/Código de etiqueta inválido/)
    expect(
      inventoryErrorMessage(
        apiError(422, "a note is required when the reason is other")
      )
    ).toMatch(/Observação/)
  })

  it("falls back to the app's wording for the network and 5xx", () => {
    expect(inventoryErrorMessage(new NetworkError("/stock", null))).toMatch(
      /Sem conexão/
    )
    expect(inventoryErrorMessage(apiError(500, "boom"))).toMatch(
      /não conseguiu responder/
    )
  })
})

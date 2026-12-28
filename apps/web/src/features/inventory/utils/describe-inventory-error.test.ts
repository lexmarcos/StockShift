import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  inventoryErrorMessage,
  unitConflict,
  unitConflictWords,
} from "./describe-inventory-error"

// The details quoted here are apps/api's own (crates/inventory: module
// app/error.rs, write_offs.rs; domain status.rs, lib.rs; migration 0014).
function apiError(status: number, detail: string): ApiError {
  return new ApiError(status, detail, null)
}

const STORE_ID = "0193a1b2-0000-7000-8000-000000000001"

describe("unitConflict", () => {
  it("reads the unit and the reason from a write-off 409", () => {
    const cases = [
      ["already sold", "sold"],
      ["in another store", "other-store"],
      ["already written off", "written-off"],
      ["in transit between stores", "in-transit"],
    ] as const
    for (const [why, reason] of cases) {
      expect(
        unitConflict(apiError(409, `unit 7K3QX9M can't be written off: ${why}`))
      ).toEqual({ code: "7K3QX9M", reason })
    }
  })

  it("reads an unknown unit from the write-off's 404", () => {
    expect(unitConflict(apiError(404, "unit 7K3QX9M not found"))).toEqual({
      code: "7K3QX9M",
      reason: "missing",
    })
  })

  it("is null for any other error", () => {
    expect(
      unitConflict(
        apiError(422, "unit 7K3QX9M can't be written off: already sold")
      )
    ).toBeNull()
    expect(unitConflict(apiError(404, `store ${STORE_ID} not found`))).toBe(
      null
    )
    expect(
      unitConflict(
        apiError(
          409,
          `store ${STORE_ID} is archived; unarchive it before adding stock`
        )
      )
    ).toBeNull()
    expect(
      unitConflict(
        apiError(409, "unit 7K3QX9M can't go from written_off to sold")
      )
    ).toBeNull()
    expect(unitConflict(new Error("boom"))).toBeNull()
  })

  it("words each reason in pt-BR", () => {
    expect(unitConflictWords("sold")).toBe("já vendida")
    expect(unitConflictWords("other-store")).toBe("está em outra loja")
    expect(unitConflictWords("written-off")).toBe("já baixada")
    expect(unitConflictWords("in-transit")).toBe("em transferência")
    expect(unitConflictWords("missing")).toBe("não encontrada")
  })
})

describe("inventoryErrorMessage", () => {
  it("never says whether a 404 exists in another store", () => {
    expect(
      inventoryErrorMessage(apiError(404, `entry ${STORE_ID} not found`))
    ).toMatch(/^Não encontrado/)
  })

  it("names the unit a write-off refused", () => {
    expect(
      inventoryErrorMessage(
        apiError(409, "unit 7K3QX9M can't be written off: already sold")
      )
    ).toBe("A unidade 7K3QX9M não pode sair (já vendida).")
    expect(inventoryErrorMessage(apiError(404, "unit 7K3QX9M not found"))).toBe(
      "A unidade 7K3QX9M não pode sair (não encontrada)."
    )
  })

  it("maps the store 409s", () => {
    expect(
      inventoryErrorMessage(
        apiError(
          409,
          "store Natal still has units in stock; write them off or move them first"
        )
      )
    ).toMatch(/ainda tem unidades em estoque/)
    expect(
      inventoryErrorMessage(
        apiError(
          409,
          "a store with this name already exists (names ignore case)"
        )
      )
    ).toBe("Já existe uma loja com esse nome.")
    expect(
      inventoryErrorMessage(
        apiError(
          409,
          `store ${STORE_ID} is archived; unarchive it before adding stock`
        )
      )
    ).toMatch(/arquivada/)
  })

  it("maps the 422s she can fix", () => {
    expect(
      inventoryErrorMessage(
        apiError(
          422,
          'unit code "7K3QX9A" has a wrong check character: a character was mistyped or swapped'
        )
      )
    ).toMatch(/Código de etiqueta inválido/)
    expect(
      inventoryErrorMessage(
        apiError(422, 'reason "other" needs a note saying what happened')
      )
    ).toMatch(/Observação/)
    expect(
      inventoryErrorMessage(
        apiError(422, 'note "aaa" is invalid: longer than 500 characters')
      )
    ).toMatch(/500 caracteres/)
    expect(
      inventoryErrorMessage(
        apiError(422, 'name "aaa" is invalid: longer than 60 characters')
      )
    ).toMatch(/60 caracteres/)
  })

  it("falls back to the app's wording for the rest", () => {
    expect(inventoryErrorMessage(new NetworkError("/stock", null))).toMatch(
      /Sem conexão/
    )
    expect(inventoryErrorMessage(apiError(500, "boom"))).toMatch(
      /não conseguiu responder/
    )
  })

  it("says nothing was recorded when another request had the key", () => {
    const used =
      "idempotency key 0193a1b2-0000-7000-8000-000000000009 was already used by another request"
    for (const detail of [used, `${used}, which made write-off w-1`])
      expect(inventoryErrorMessage(apiError(409, detail))).toBe(
        "Nada foi registrado agora: o app repetiu um envio anterior. Confira e tente de novo."
      )
  })
})

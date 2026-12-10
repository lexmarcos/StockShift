import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"

import {
  alreadySettled,
  inventoryErrorMessage,
  notInTransfer,
  openCountId,
  unitConflict,
} from "./describe-inventory-error"

// Transfers and counts. The details quoted here are apps/api's own
// (crates/inventory module app/error.rs, transfers.rs, counts.rs; domain
// lib.rs; migrations 0015 and 0017).
function apiError(status: number, detail: string): ApiError {
  return new ApiError(status, detail, null)
}

const COUNT_ID = "0193a1b2-0000-7000-8000-000000000009"
const TRANSFER_ID = "0193a1b2-0000-7000-8000-000000000007"

describe("transfer refusals", () => {
  it("reads the unit a transfer can't take and why", () => {
    expect(
      unitConflict(
        apiError(409, "unit 7K3QX9M can't be transferred: in another store")
      )
    ).toEqual({ code: "7K3QX9M", reason: "other-store" })
    expect(
      inventoryErrorMessage(
        apiError(
          409,
          "unit 7K3QX9M can't be transferred: in transit between stores"
        )
      )
    ).toBe("A unidade 7K3QX9M não pode sair (em transferência).")
  })

  it("names the unit a receipt says isn't part of the transfer", () => {
    const error = apiError(
      409,
      "unit 7K3QX9M can't be received: it is not part of this transfer"
    )
    expect(notInTransfer(error)).toBe("7K3QX9M")
    expect(inventoryErrorMessage(error)).toBe(
      "A unidade 7K3QX9M não faz parte desta transferência. Separe-a e confira de onde veio."
    )
    expect(notInTransfer(apiError(404, "unit 7K3QX9M not found"))).toBeNull()
  })

  it("says who receives when the origin's side tries", () => {
    expect(
      inventoryErrorMessage(
        apiError(
          403,
          "only people of the destination store Janduís can receive or complete this transfer"
        )
      )
    ).toBe(
      "Só quem está em Janduís confirma a chegada e conclui esta transferência."
    )
  })

  it("words the completion's refusals", () => {
    expect(
      inventoryErrorMessage(
        apiError(
          422,
          `transfer ${TRANSFER_ID} still has units in transit: say whether they return or are lost`
        )
      )
    ).toBe(
      "Ainda há unidades a caminho. Diga se voltam para a loja de origem ou se foram perdidas."
    )
    expect(
      inventoryErrorMessage(
        apiError(409, `transfer ${TRANSFER_ID} is already completed`)
      )
    ).toBe("Esta transferência já foi concluída.")
    expect(
      inventoryErrorMessage(
        apiError(
          422,
          `from_store_id and to_store_id must differ, both are ${TRANSFER_ID}`
        )
      )
    ).toBe(
      "A loja de destino tem de ser outra. Escolha para onde as unidades vão."
    )
  })
})

describe("count refusals", () => {
  it("reads the open count's id (UUID or not)", () => {
    expect(
      openCountId(
        apiError(
          409,
          `store Natal already has an open count ${COUNT_ID}; close it first`
        )
      )
    ).toBe(COUNT_ID)
    expect(
      openCountId(
        apiError(
          409,
          "store Natal already has an open count c-1; close it first"
        )
      )
    ).toBe("c-1")
    expect(openCountId(apiError(409, "count c-1 is already closed"))).toBeNull()
  })

  it("words a closed count, for scans and closing", () => {
    for (const detail of [
      `count ${COUNT_ID} is already closed`,
      `count ${COUNT_ID} is closed; scans are read-only`,
    ])
      expect(inventoryErrorMessage(apiError(409, detail))).toBe(
        "Esta contagem já foi encerrada."
      )
  })

  it("words the batch size", () => {
    expect(
      inventoryErrorMessage(
        apiError(422, "unit_codes must have between 1 and 200 codes, got 201")
      )
    ).toBe("No máximo 200 unidades por vez. Divida em duas.")
  })
})

describe("alreadySettled", () => {
  it("is true only for a completion or closing that already happened", () => {
    expect(
      alreadySettled(
        apiError(409, `transfer ${TRANSFER_ID} is already completed`)
      )
    ).toBe(true)
    expect(
      alreadySettled(apiError(409, `count ${COUNT_ID} is already closed`))
    ).toBe(true)
    expect(
      alreadySettled(
        apiError(409, `count ${COUNT_ID} is closed; scans are read-only`)
      )
    ).toBe(false)
    expect(
      alreadySettled(apiError(422, `count ${COUNT_ID} is already closed`))
    ).toBe(false)
  })
})

describe("archiving a store", () => {
  it("says what keeps the store open", () => {
    expect(
      inventoryErrorMessage(
        apiError(409, "store Natal has an open transfer; complete it first")
      )
    ).toBe(
      "Esta loja tem uma transferência a caminho. Conclua a transferência antes de arquivar."
    )
    expect(
      inventoryErrorMessage(
        apiError(409, "store Natal has an open count; close it first")
      )
    ).toBe(
      "Esta loja tem uma contagem aberta. Encerre a contagem antes de arquivar."
    )
  })
})

import { describe, expect, it } from "vitest"

import {
  expiredWriteOffState,
  expiredWriteOffStore,
  notExpiredWords,
} from "./expired-write-off"

describe("expiredWriteOffStore", () => {
  it("reads back the store, beside whatever else the state has", () => {
    const state = { ...expiredWriteOffState("store-natal"), cameFrom: null }
    expect(expiredWriteOffStore(state)).toBe("store-natal")
  })

  it.each([null, "store-natal", {}, { writeOffExpiredIn: 1 }])(
    "asks for nothing with %j",
    (state) => {
      expect(expiredWriteOffStore(state)).toBeNull()
    }
  )
})

function unit(expired: boolean, expires_on: string | null) {
  return { expired, lot: { id: "l-1", code: null, expires_on } }
}

describe("notExpiredWords", () => {
  it.each([
    [unit(true, "2026-12-20"), null],
    [unit(false, "2026-12-25"), "Não venceu: vence hoje"],
    [unit(false, "2028-07-28"), "Não venceu: vence em 28/07/2028"],
    [unit(false, null), "Não venceu: sem validade"],
  ])("%j → %s", (given, words) => {
    expect(notExpiredWords(given, "2026-12-25")).toBe(words)
  })
})

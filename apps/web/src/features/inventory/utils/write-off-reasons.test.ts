import { describe, expect, it } from "vitest"

import {
  MAX_NOTE_LENGTH,
  unitStatusWords,
  writeOffProblems,
  writeOffReasonWords,
} from "./write-off-reasons"

describe("writeOffProblems", () => {
  it("asks for a reason, and a note for Outro", () => {
    expect(writeOffProblems({ reason: null, note: "" })).toEqual({
      reason: "Escolha o motivo da baixa.",
    })
    expect(writeOffProblems({ reason: "other", note: "  " })).toEqual({
      note: "Escreva o motivo da baixa.",
    })
    expect(writeOffProblems({ reason: "damaged", note: "" })).toEqual({})
  })

  it("stops a note longer than the API takes", () => {
    expect(
      writeOffProblems({ reason: "lost", note: "a".repeat(MAX_NOTE_LENGTH) })
    ).toEqual({})
    expect(
      writeOffProblems({
        reason: "lost",
        note: "a".repeat(MAX_NOTE_LENGTH + 1),
      })
    ).toEqual({ note: "Observação com no máximo 500 caracteres." })
  })
})

describe("unitStatusWords", () => {
  it("words every status", () => {
    expect(unitStatusWords("in_stock")).toBe("Em estoque")
    expect(unitStatusWords("in_transit")).toBe("Em transferência")
    expect(unitStatusWords("sold")).toBe("Vendida")
    expect(unitStatusWords("written_off")).toBe("Baixada")
  })
})

describe("writeOffReasonWords", () => {
  it("words every reason", () => {
    expect(writeOffReasonWords("damaged")).toBe("Avariado")
    expect(writeOffReasonWords("own_use")).toBe("Uso próprio")
    expect(writeOffReasonWords("other")).toBe("Outro")
  })
})

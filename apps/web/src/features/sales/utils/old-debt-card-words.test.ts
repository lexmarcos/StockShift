import { describe, expect, it } from "vitest"

import { formatCardIssues } from "./old-debt-card-words"

describe("formatCardIssues", () => {
  it("names the place as the paper card does", () => {
    expect(
      formatCardIssues([
        { path: ["lines", 2, "amount_cents"] },
        { path: ["questions", 0] },
        { path: ["customer", "phone"] },
        { path: [], keys: ["cor"] },
        { path: [] },
      ])
    ).toEqual([
      "Linha 3: valor",
      "Pergunta 1",
      "Telefone",
      "Campo que não existe no formato: cor",
      "Ficha",
    ])
  })

  it("says each once, and counts what it leaves out", () => {
    const issues = Array.from({ length: 9 }, (_, at) => ({
      path: ["lines", at, "date"],
    }))
    const words = formatCardIssues([...issues, ...issues])
    expect(words).toHaveLength(7)
    expect(words.at(-1)).toBe("E mais 3.")
  })
})

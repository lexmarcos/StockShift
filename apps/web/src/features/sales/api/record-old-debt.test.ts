import { describe, expect, it } from "vitest"

import { oldDebtInputSchema } from "./record-old-debt"

const typed = { amount: "150,00", asOf: "2026-12-21", dueOn: "", note: "" }

function problems(change: Partial<typeof typed>): string[] {
  const result = oldDebtInputSchema("2026-12-27").safeParse({
    ...typed,
    ...change,
  })
  return result.success ? [] : result.error.issues.map(({ message }) => message)
}

describe("oldDebtInputSchema", () => {
  it("takes an amount and a day; the rest may stay blank", () => {
    expect(problems({})).toEqual([])
    expect(problems({ dueOn: "2020-01-01", note: "Caderno" })).toEqual([])
  })

  it.each([
    [{ amount: "" }, "Informe quanto falta pagar."],
    [{ amount: "0" }, "Informe um valor maior que zero."],
    [{ amount: "abc" }, "Valor inválido. Use só números, como 150,00."],
    [{ asOf: "" }, "Escolha uma data entre 01/01/2000 e 27/12/2026."],
    [{ asOf: "2026-12-28" }, "Escolha uma data entre 01/01/2000 e 27/12/2026."],
    [
      { dueOn: "2032-01-01" },
      "Escolha uma data entre 01/01/2000 e 27/12/2031.",
    ],
    [
      { note: "a".repeat(501) },
      "A observação passa de 500 caracteres. Encurte o texto.",
    ],
  ])("%o → %s", (change, message) => {
    expect(problems(change)).toEqual([message])
  })
})

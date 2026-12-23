import { describe, expect, it } from "vitest"

import {
  belowCostWarning,
  entryLineToast,
  photoReadWords,
} from "./registration-words"

/** Intl puts a no-break space after "R$"; compare with plain spaces. */
function plain(text: string | null): string | null {
  return text === null ? null : text.replace(/\s/g, " ")
}

describe("the sale price below the cost", () => {
  it("warns below and at the cost, with both prices", () => {
    expect(plain(belowCostWarning("19,90", "24,90"))).toBe(
      "O preço de venda (R$ 19,90) está abaixo do custo (R$ 24,90). Confira se os valores não estão trocados."
    )
    expect(plain(belowCostWarning("24,90", "24,90"))).toBe(
      "O preço de venda (R$ 24,90) é igual ao custo. Confira se os valores estão certos."
    )
  })

  it("says nothing above the cost or before both are prices", () => {
    expect(belowCostWarning("49,90", "24,90")).toBeNull()
    expect(belowCostWarning("", "24,90")).toBeNull()
    expect(belowCostWarning("19,90", "abc")).toBeNull()
  })
})

describe("what the photo filled", () => {
  it("lists the fields in words, agreeing in gender and number", () => {
    expect(photoReadWords(["name", "brandId", "label"])).toBe(
      "Nome, marca e tamanho lidos da foto. Confira."
    )
    expect(photoReadWords(["brandId"])).toBe("Marca lida da foto. Confira.")
    expect(photoReadWords(["name"])).toBe("Nome lido da foto. Confira.")
    expect(photoReadWords(["categoryId", "label"])).toBe(
      "Categoria e tamanho lidos da foto. Confira."
    )
  })

  it("says when it filled nothing the page shows", () => {
    expect(photoReadWords([])).toBe(
      "A foto não trouxe nome, marca nem tamanho. Preencha à mão."
    )
    expect(photoReadWords(["description"])).toBe(
      "A foto não trouxe nome, marca nem tamanho. Preencha à mão."
    )
  })
})

describe("the toast once the line is written", () => {
  it("names the product and the units by how the line came", () => {
    expect(entryLineToast("registered", "Batom Matte", 2, "added")).toEqual({
      tone: "success",
      title: "Batom Matte cadastrado: 2 un. na entrada",
    })
    expect(entryLineToast("chosen", "Kaiak · 50 ml", 2, "added").title).toBe(
      "Kaiak · 50 ml: 2 un. na entrada"
    )
    expect(entryLineToast("existing", "Kaiak · 50 ml", 1, "added").title).toBe(
      "Este código já tem cadastro: Kaiak · 50 ml. Incluído na entrada."
    )
  })

  it("says why the line didn't go in", () => {
    expect(entryLineToast("registered", "Batom", 2, "locked")).toEqual({
      tone: "info",
      title:
        "Batom cadastrado. A entrada espera “Tentar de novo”: inclua o produto depois.",
    })
    expect(entryLineToast("registered", "Batom", 2, "full")).toEqual({
      tone: "warning",
      title:
        "Batom cadastrado. A entrada chegou a 100 itens: registre esta e dê outra entrada para o resto.",
    })
    expect(entryLineToast("chosen", "Batom", 2, "present").title).toBe(
      "Batom. Já estava na entrada."
    )
  })
})

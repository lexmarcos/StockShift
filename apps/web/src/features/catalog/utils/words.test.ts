import { describe, expect, it } from "vitest"

import { joinNames, productCountLabel } from "./words"

describe("productCountLabel", () => {
  it.each([
    [0, "Nenhum produto"],
    [1, "1 produto"],
    [12, "12 produtos"],
  ])("%i → %s", (count, label) => {
    expect(productCountLabel(count)).toBe(label)
  })
})

describe("joinNames", () => {
  it.each([
    [[], ""],
    [["Avon"], "Avon"],
    [["Avon", "Natura"], "Avon e Natura"],
    [
      ["Avon", "Natura", "O Boticário", "Eudora"],
      "Avon, Natura, O Boticário e Eudora",
    ],
  ])("%j → %s", (names, text) => {
    expect(joinNames(names)).toBe(text)
  })
})

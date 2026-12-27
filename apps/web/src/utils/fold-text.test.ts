import { describe, expect, it } from "vitest"

import { foldText } from "./fold-text"

describe("foldText", () => {
  it("ignores case and accents", () => {
    expect(foldText("JANDUÍS")).toBe("janduis")
    expect(foldText("Conceição")).toBe(foldText("conceicao"))
  })
})

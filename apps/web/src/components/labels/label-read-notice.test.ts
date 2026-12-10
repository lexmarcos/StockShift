import { describe, expect, it } from "vitest"

import { labelReadNotice, readUnitLabel } from "./read-unit-label"

describe("labelReadNotice", () => {
  it("says why a read isn't sent, and nothing for our codes", () => {
    expect(labelReadNotice(readUnitLabel("https://natura.com.br"))).toBe(
      "Esta etiqueta não é do StockShift."
    )
    expect(labelReadNotice(readUnitLabel("SS1:7K3QX9A"))).toBe(
      "Código de etiqueta inválido: 7K3QX9A. Leia de novo."
    )
    expect(labelReadNotice(readUnitLabel("SS1:7K3QX9M"))).toBeNull()
  })
})

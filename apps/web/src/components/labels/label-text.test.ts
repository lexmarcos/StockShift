import { describe, expect, it } from "vitest"

import {
  detailText,
  expiryText,
  fitDetail,
  productText,
  truncateToWidth,
  wrapToLines,
  type TextStyle,
} from "@/components/labels/label-text"
import { textWidthMm } from "@/lib/page-drawing"
import { seededRandom } from "@/testing/seeded-random"

const SMALL: TextStyle = { font: "text", sizePt: 5 }
const BOLD: TextStyle = { font: "text-bold", sizePt: 5 }

describe("truncateToWidth", () => {
  it("leaves text that fits alone", () => {
    expect(truncateToWidth("Kaiak", 20, SMALL)).toBe("Kaiak")
  })

  it("cuts to the width and ends in an ellipsis", () => {
    const cut = truncateToWidth("Kaiak Aventura Masculino", 10, SMALL)

    expect(cut).toMatch(/^Kaiak Av.*…$/)
    expect(textWidthMm(cut, "text", 5)).toBeLessThanOrEqual(10)
  })

  it("drops a separator before the ellipsis", () => {
    const width = textWidthMm("Val. 03/27 ·…", "text-bold", 5) + 0.01

    expect(truncateToWidth("Val. 03/27 · Lote X1", width, BOLD)).toBe(
      "Val. 03/27…"
    )
  })

  it("gives nothing when not even the ellipsis fits", () => {
    expect(truncateToWidth("Kaiak", 0.1, SMALL)).toBe("")
  })

  it("never exceeds the width (seeded)", () => {
    const next = seededRandom(5)
    for (let i = 0; i < 200; i += 1) {
      const text = "Óleo Trifásico Ekos Maracujá 200 ml".slice(
        0,
        5 + Math.floor(next() * 30)
      )
      const width = 1 + next() * 20

      expect(
        textWidthMm(truncateToWidth(text, width, SMALL), "text", 5)
      ).toBeLessThanOrEqual(width)
    }
  })
})

describe("wrapToLines", () => {
  it("breaks at spaces and ellipsizes the last line", () => {
    const lines = wrapToLines(
      "Desodorante Colônia Kaiak Aventura Masculino 100 ml",
      12,
      SMALL,
      2
    )

    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe("Desodorante")
    expect(lines[1]).toMatch(/…$/)
  })

  it("uses fewer lines when the text is short", () => {
    expect(wrapToLines("Malbec", 10, SMALL, 3)).toEqual(["Malbec"])
  })

  it("cuts a word longer than a line", () => {
    const [first] = wrapToLines("Supercalifragilístico", 5, SMALL, 2)

    expect(first && textWidthMm(first, "text", 5)).toBeLessThanOrEqual(5)
    expect(first?.length).toBeGreaterThan(0)
  })

  it("prints nothing for zero lines or empty text", () => {
    expect(wrapToLines("Kaiak", 10, SMALL, 0)).toEqual([])
    expect(wrapToLines("  ", 10, SMALL, 2)).toEqual([])
  })

  it("keeps every line within the width and the words in order (seeded)", () => {
    const words =
      "Loção Hidratante Desodorante Corporal Tododia Algodão 400 ml Natura".split(
        " "
      )
    const next = seededRandom(8)
    for (let i = 0; i < 100; i += 1) {
      const text = words
        .slice(0, 1 + Math.floor(next() * words.length))
        .join(" ")
      // Wider than any one word: no word is cut, so the lines rejoin.
      const width = 12 + next() * 20
      const lines = wrapToLines(text, width, SMALL, 3)

      for (const line of lines)
        expect(textWidthMm(line, "text", 5)).toBeLessThanOrEqual(width)
      expect(lines.length).toBeLessThanOrEqual(3)
      expect(text.startsWith(lines.join(" ").replace(/…$/, ""))).toBe(true)
    }
  })
})

describe("label words", () => {
  it("joins product and variant, printable", () => {
    expect(productText("Kaiak 🌿", "Aventura 100 ml")).toBe(
      "Kaiak Aventura 100 ml"
    )
    expect(productText("Malbec", null)).toBe("Malbec")
  })

  it("prints the expiry as month and two-digit year", () => {
    expect(expiryText("2027-03-31")).toBe("Val. 03/27")
    expect(() => expiryText("31/03/2027")).toThrow(
      /"31\/03\/2027" is not a YYYY-MM-DD/
    )
  })

  it("puts the expiry before the lot", () => {
    expect(detailText({ expiresOn: "2027-03-31", lotCode: "L22" })).toBe(
      "Val. 03/27 · Lote L22"
    )
    expect(detailText({ lotCode: "L22" })).toBe("Lote L22")
    expect(detailText({})).toBe("")
  })

  it("keeps the whole expiry rather than half a lot", () => {
    expect(
      fitDetail({ expiresOn: "2027-03-31", lotCode: "L2201A" }, 9, BOLD)
    ).toBe("Val. 03/27")
    expect(
      fitDetail({ expiresOn: "2027-03-31", lotCode: "L2" }, 40, BOLD)
    ).toBe("Val. 03/27 · Lote L2")
  })
})

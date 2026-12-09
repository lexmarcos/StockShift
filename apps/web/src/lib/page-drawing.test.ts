import { jsPDF } from "jspdf"
import { describe, expect, it } from "vitest"

import {
  inkBounds,
  MM_PER_PT,
  printableText,
  textWidthMm,
  type PageFont,
} from "@/lib/page-drawing"
import { WIN_ANSI_CHARACTERS } from "@/lib/standard-font-metrics"

const JSPDF_FONT: Record<PageFont, [string, string]> = {
  code: ["courier", "bold"],
  text: ["helvetica", "normal"],
  "text-bold": ["helvetica", "bold"],
}

describe("textWidthMm", () => {
  // The table must be what jsPDF places text with, or a line that fits here
  // runs past the label edge in the PDF.
  it.each<PageFont>(["code", "text", "text-bold"])(
    "agrees with jsPDF for every printable character in %s",
    (font) => {
      const doc = new jsPDF({ unit: "mm" })
      doc.setFont(...JSPDF_FONT[font])
      const mismatches = Array.from(WIN_ANSI_CHARACTERS).filter((character) => {
        const theirs = doc.getStringUnitWidth(character) * 10 * MM_PER_PT
        return Math.abs(textWidthMm(character, font, 10) - theirs) > 1e-9
      })

      expect(mismatches).toEqual([])
    }
  )

  it("measures Courier as 0.6 em per character", () => {
    expect(textWidthMm("7K3 QX9M", "code", 10)).toBeCloseTo(8 * 6 * MM_PER_PT)
  })

  it("refuses a character the fonts can't print, naming it", () => {
    expect(() => textWidthMm("ok 🌸", "text", 10)).toThrow(/"🌸"/)
  })
})

describe("printableText", () => {
  it("keeps Portuguese accents", () => {
    expect(printableText("Loção Açaí Pêssego Óleo")).toBe(
      "Loção Açaí Pêssego Óleo"
    )
  })

  it("drops emoji and keeps base letters of accents the fonts lack", () => {
    expect(printableText("Óleo 🌸 Ekos ő")).toBe("Óleo Ekos o")
  })

  it("collapses whitespace, no-break spaces and soft hyphens", () => {
    expect(printableText("  Kaiak  Aven­tura\n100 ml ")).toBe(
      "Kaiak Aventura 100 ml"
    )
  })

  it("composes decomposed accents before deciding", () => {
    expect(printableText("Loção")).toBe("Loção")
  })
})

describe("inkBounds", () => {
  it("boxes a text line from ascent to descent", () => {
    const [box] = inkBounds({
      kind: "text",
      text: "AB",
      x: 1,
      y: 10,
      font: "code",
      sizePt: 10,
    })
    const em = 10 * MM_PER_PT

    expect(box?.x).toBe(1)
    expect(box?.y).toBeCloseTo(10 - 0.63 * em)
    expect(box?.height).toBeCloseTo(0.79 * em)
    expect(box?.width).toBeCloseTo(1.2 * em)
  })

  it("widens a line by its stroke", () => {
    const [box] = inkBounds({
      kind: "line",
      x1: 5,
      y1: 0,
      x2: 5,
      y2: 10,
      widthMm: 0.2,
    })

    expect(box?.x).toBeCloseTo(4.9)
    expect(box?.y).toBeCloseTo(-0.1)
    expect(box?.width).toBeCloseTo(0.2)
    expect(box?.height).toBeCloseTo(10.2)
  })
})

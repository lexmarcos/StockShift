import { strFromU8, unzlibSync } from "fflate"
import { describe, expect, it } from "vitest"

import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { planSheets } from "@/components/labels/sheet-plan"
import { renderPdf } from "@/lib/label-pdf"
import { encodeQr } from "@/lib/qr-code"

const LABEL = {
  code: "7K3QX9M",
  productName: "Loção Hidratante Açaí",
  expiresOn: "2027-03-31",
}

function pdfOf(
  layoutId: keyof typeof LABEL_LAYOUTS,
  count: number,
  skip = 0
): string {
  const layout = LABEL_LAYOUTS[layoutId]
  const labels = Array.from({ length: count }, () => LABEL)
  const bytes = renderPdf(
    planSheets({ labels, layout, skip, copies: 1 }, encodeQr),
    { title: "Etiquetas" }
  )
  return new TextDecoder("latin1").decode(bytes)
}

function mediaBoxes(pdf: string): number[][] {
  return [...pdf.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map((match) =>
    (match[1] ?? "").trim().split(/\s+/).map(Number)
  )
}

/** Page content streams, inflated (jsPDF compresses them). */
function contents(pdf: string): string[] {
  return [
    ...pdf.matchAll(/\/FlateDecode[^]*?stream\r?\n([^]*?)\r?\nendstream/g),
  ].flatMap((match) => {
    const raw = Uint8Array.from(match[1] ?? "", (character) =>
      character.charCodeAt(0)
    )
    try {
      return [strFromU8(unzlibSync(raw), true)]
    } catch {
      return []
    }
  })
}

describe("renderPdf", () => {
  it("writes one A4 page per sheet (595.28 × 841.89 pt)", () => {
    const pdf = pdfOf("pimaco-a4249", 130, 3)
    const boxes = mediaBoxes(pdf)

    expect(pdf.startsWith("%PDF-")).toBe(true)
    expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(2)
    expect(boxes).toHaveLength(2)
    for (const [x, y, width, height] of boxes) {
      expect([x, y]).toEqual([0, 0])
      expect(width).toBeCloseTo(595.28, 2)
      expect(height).toBeCloseTo(841.89, 2)
    }
  })

  it("writes a thermal label as its own 40 × 25 mm landscape page", () => {
    const pdf = pdfOf("thermal-40x25", 3)
    const boxes = mediaBoxes(pdf)

    expect(boxes).toHaveLength(3)
    expect(boxes[0]?.[2]).toBeCloseTo((40 / 25.4) * 72, 2)
    expect(boxes[0]?.[3]).toBeCloseTo((25 / 25.4) * 72, 2)
  })

  it("asks viewers not to scale it when printing", () => {
    expect(pdfOf("pimaco-a4251", 1)).toMatch(/\/PrintScaling \/None/)
  })

  it("fills each QR as one path and prints the text", () => {
    const [page] = contents(pdfOf("pimaco-a4251", 2))

    // Two labels: two QR paths, each closed by a single fill.
    expect(page?.match(/ re\n(?:[^\n]* re\n)*[^\n]* re\nf\n/g)).toHaveLength(2)
    expect(page).toContain("(7K3 QX9M) Tj")
    expect(page).toContain("(Val. 03/27) Tj")
  })

  it("keeps Portuguese accents (WinAnsi)", () => {
    const [page] = contents(pdfOf("pimaco-a4251", 1))

    expect(page).toContain("(Loção Hidratante) Tj")
    expect(page).toContain("(Açaí) Tj")
  })

  it("refuses to write a PDF without pages", () => {
    expect(() => renderPdf([], { title: "x" })).toThrow(
      /at least one page, got none/
    )
  })
})

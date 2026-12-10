import { strFromU8, unzlibSync } from "fflate"

// Reading a written PDF back in tests: the page boxes and the text drawn.

/**
 * The PDF's bytes as a string (each byte one Latin-1 character).
 *
 * @example const pdf = pdfString(renderPdf(pages, { title: "Recibo" }))
 */
export function pdfString(bytes: ArrayBuffer): string {
  return new TextDecoder("latin1").decode(bytes)
}

/** Each page's MediaBox `[x, y, width, height]`, in points. */
export function mediaBoxes(pdf: string): number[][] {
  return [...pdf.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map((match) =>
    (match[1] ?? "").trim().split(/\s+/).map(Number)
  )
}

/**
 * Page content streams, inflated (jsPDF compresses them).
 *
 * @example expect(contents(pdf)[0]).toContain("(Total) Tj")
 */
export function contents(pdf: string): string[] {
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

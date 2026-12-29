import { describe, expect, it } from "vitest"

import { renderPdf } from "@/lib/label-pdf"
import {
  inkBounds,
  printableText,
  type DrawnPage,
  type DrawOp,
} from "@/lib/page-drawing"
import { headerJpeg } from "@/testing/fake-image-printer"
import { contents, mediaBoxes, pdfString } from "@/testing/pdf-bytes"
import {
  fiadoSale,
  MARIA_PAYMENT,
  mariaAccount,
  soldUnit,
} from "@/testing/receipt-fixtures"
import type { Sale } from "@/types/api"

import { RECEIPT_LAYOUT, receiptPages } from "./receipt-pages"
import { paymentReceipt } from "./receipt-payment"
import { saleReceipt } from "./receipt-sale"

const COMPANY = "Ana Cosméticos"
const ISSUED = "10/12/2026, 14:35"
const { left, width, heightMm } = RECEIPT_LAYOUT

type TextOp = Extract<DrawOp, { kind: "text" }>

function texts(page: DrawnPage): TextOp[] {
  return page.ops.filter((op): op is TextOp => op.kind === "text")
}

function allTexts(pages: readonly DrawnPage[]): string[] {
  return pages.flatMap((page) => texts(page).map((op) => op.text))
}

function pagesOf(sale: Sale): DrawnPage[] {
  return receiptPages(saleReceipt(sale, COMPANY), ISSUED, null)
}

/** A sale of `count` different products at R$ 10,00, by Pix. */
function saleWith(count: number, name = (at: number) => `Batom ${at}`): Sale {
  const total = count * 1000
  return fiadoSale({
    lines: Array.from({ length: count }, (_, at) =>
      soldUnit(`U${at}`, name(at), "Vermelho", 1000)
    ),
    subtotal_cents: total,
    discount_cents: 0,
    total_cents: total,
    payments: [{ method: "pix", amount_cents: total }],
    fiado: null,
  })
}

/** `saleWith(count)` (30 or more) with R$ 300,00 of it on fiado in 3 installments. */
function fiadoSaleWith(count: number): Sale {
  const sale = saleWith(count)
  return {
    ...sale,
    payments: [
      { method: "pix", amount_cents: sale.total_cents - 30_000 },
      { method: "fiado", amount_cents: 30_000 },
    ],
    fiado: fiadoSale().fiado,
  }
}

/** Ink inside the column and above the bottom margin; text printable as is. */
function expectInsideColumn(pages: readonly DrawnPage[]): void {
  for (const page of pages) {
    expect([page.widthMm, page.heightMm]).toEqual([210, 297])
    for (const op of page.ops) {
      for (const box of inkBounds(op)) {
        expect(box.x).toBeGreaterThanOrEqual(left - 0.01)
        expect(box.x + box.width).toBeLessThanOrEqual(left + width + 0.01)
        expect(box.y).toBeGreaterThanOrEqual(0)
        expect(box.y + box.height).toBeLessThanOrEqual(heightMm - 5)
      }
      if (op.kind === "text") expect(printableText(op.text)).toBe(op.text)
    }
  }
}

function pageOf(pages: readonly DrawnPage[], text: string): number {
  return pages.findIndex((page) => texts(page).some((op) => op.text === text))
}

describe("receiptPages", () => {
  it("draws a usual fiado sale on one A4 page, inside the 90 mm column", () => {
    const pages = pagesOf(fiadoSale())

    expect(pages).toHaveLength(1)
    expectInsideColumn(pages)
    expect(allTexts(pages)).toEqual(
      expect.arrayContaining([
        "Ana Cosméticos",
        "Loja Natal",
        "Recibo de venda nº 3F9A2C",
        "10/12/2026, 14:32",
        "Cliente: Maria Souza",
        "Kaiak · 100 ml",
        "R$ 279,80",
        "2 × R$ 139,90",
        "Desconto",
        "-R$ 4,70",
        "Total",
        "R$ 330,00",
        "Parcela 3 de 3",
        "vencimento 10/03/2027 · Em aberto",
        "Falta pagar",
        "Emitido em 10/12/2026, 14:35",
        "Este recibo não é documento fiscal.",
      ])
    )
    expect(allTexts(pages).some((text) => text.startsWith("Página"))).toBe(
      false
    )
  })

  it("puts amounts on the column's right edge, on their label's line", () => {
    const [page] = pagesOf(fiadoSale())
    const total = texts(page ?? { widthMm: 0, heightMm: 0, ops: [] })
    const label = total.find((op) => op.text === "Total")
    const amount = total.find((op) => op.text === "R$ 330,00")

    expect(amount?.y).toBe(label?.y)
    const [box] = amount ? inkBounds(amount) : []
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(left + width, 6)
  })

  it("never prints cost, profit, unit codes, lots or the note", () => {
    const text = allTexts(pagesOf(fiadoSale())).join("\n")

    for (const hidden of ["77,77", "233,31", "96,69", "7K3QX9M", "KA77"])
      expect(text).not.toContain(hidden)
    expect(text).not.toContain("Entregar")
  })

  it("wraps a long product name inside the column, left of its amount", () => {
    const long =
      "Desodorante Colônia Kaiak Aventura Masculino Edição Especial de Colecionador Natal Coleção Limitada Super Extra"
    const pages = pagesOf(saleWith(1, () => long))
    // The item's label lines are drawn first, then its amount.
    const drawn = allTexts(pages)
    const start = drawn.findIndex((text) => text.startsWith("Desodorante"))
    const lines = drawn.slice(start, drawn.indexOf("R$ 10,00", start))

    expectInsideColumn(pages)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join(" ")).toBe(`${long} · Vermelho`)
  })

  it("drops characters the PDF fonts can't print, keeping accents", () => {
    const pages = pagesOf(saleWith(1, () => "Óleo 🌸 Ekos 漢字 Maracujá"))

    expect(allTexts(pages)).toContain("Óleo Ekos Maracujá · Vermelho")
    expectInsideColumn(pages)
  })

  it("paginates a long sale: continuation title and 'Página n de N' on each page", () => {
    const pages = pagesOf(saleWith(90))

    expect(pages.length).toBeGreaterThan(1)
    expectInsideColumn(pages)
    pages.forEach((page, at) => {
      expect(texts(page).map((op) => op.text)).toContain(
        `Página ${at + 1} de ${pages.length}`
      )
    })
    const [, second] = pages
    expect(second && texts(second)[0]?.text).toBe(
      "Recibo de venda nº 3F9A2C (continuação)"
    )
    expect(
      allTexts(pages).filter((text) => text.startsWith("Batom"))
    ).toHaveLength(90)
  })

  it("keeps each heading with the row after it, and each total with its amount", () => {
    // 30 to 75 items move the blocks after them across a page break.
    for (let count = 30; count <= 75; count += 1) {
      const pages = pagesOf(fiadoSaleWith(count))

      expect(pageOf(pages, "Pagamento")).toBe(pageOf(pages, "Pix"))
      expect(pageOf(pages, "Parcelas do fiado")).toBe(
        pageOf(pages, "Parcela 1 de 3")
      )
      // The first "R$ N,00" is the total's (rows after it repeat no total).
      expect(pageOf(pages, "Total")).toBe(pageOf(pages, `R$ ${count * 10},00`))
      expect(pageOf(pages, "Falta pagar")).toBe(
        pages.findLastIndex((page) =>
          texts(page).some((op) => op.text === "R$ 300,00")
        )
      )
    }
  })

  it("draws a payment receipt: what was received, what it settled, the balance", () => {
    const receipt = paymentReceipt(MARIA_PAYMENT, mariaAccount(true), {
      company: COMPANY,
      today: "2027-01-15",
      stores: ["Natal"],
    })
    const pages = receiptPages(receipt, ISSUED, null)

    expectInsideColumn(pages)
    expect(allTexts(pages)).toEqual(
      expect.arrayContaining([
        "Recibo de pagamento nº 00B7E1",
        "Valor recebido",
        "R$ 150,00",
        "Dinheiro",
        "Referente a",
        "vencimento 10/02/2027 · parte da parcela de R$ 100,00",
        "Saldo do fiado (Natal) em 15/01/2027",
      ])
    )
    expect(allTexts(pages).join(" ")).toContain(
      "Parcela 2 de 3 da venda nº 3F9A2C"
    )
  })
})

describe("the company's logo", () => {
  type ImageOp = Extract<DrawOp, { kind: "image" }>
  const images = (page: DrawnPage | undefined) =>
    (page?.ops ?? []).filter((op): op is ImageOp => op.kind === "image")
  const LOGOS = [
    { width: 709, height: 236 },
    { width: 260, height: 260 },
    { width: 60, height: 260 },
    { width: 40, height: 40 },
  ]

  it.each(LOGOS)(
    "goes centred above the company's name ($width × $height px)",
    (size) => {
      const logo = headerJpeg(size)
      const pages = receiptPages(
        saleReceipt(fiadoSale(), COMPANY),
        ISSUED,
        logo
      )

      expectInsideColumn(pages)
      const [image, ...others] = images(pages[0])
      expect(others).toEqual([])
      expect(image?.jpeg).toBe(logo.jpeg)
      if (!image) throw new Error("no logo on the first page")
      expect(image.x + image.width / 2).toBeCloseTo(left + width / 2, 5)
      expect(image.width / image.height).toBeCloseTo(
        size.width / size.height,
        5
      )
      const name = pages.flatMap(texts)[0]
      if (!name) throw new Error("no text on the receipt")
      expect(name.text).toBe(COMPANY)
      const nameTop = Math.min(...inkBounds(name).map((box) => box.y))
      expect(nameTop).toBeGreaterThan(image.y + image.height)
    }
  )

  it("prints on the first page only, and splits no block of the rest", () => {
    const receipt = saleReceipt(saleWith(90), COMPANY)
    const pages = receiptPages(
      receipt,
      ISSUED,
      headerJpeg({ width: 600, height: 200 })
    )

    expectInsideColumn(pages)
    expect(pages.map((page) => images(page).length)).toEqual(
      pages.map((_, at) => (at === 0 ? 1 : 0))
    )
  })

  it("is embedded in the file as it was made", () => {
    const receipt = saleReceipt(fiadoSale(), COMPANY)
    const logo = headerJpeg({ width: 600, height: 200 })
    const pdf = pdfString(
      renderPdf(receiptPages(receipt, ISSUED, logo), { title: "recibo" })
    )

    expect(pdf).toMatch(/\/Subtype \/Image/)
    expect(pdf).toMatch(/\/Width 600/)
    expect(pdf).toMatch(/\/Height 200/)
    expect(pdf).toContain("/DCTDecode")
  })
})

function pdfOf(sale: Sale): string {
  const pages = receiptPages(saleReceipt(sale, COMPANY), ISSUED, null)
  return pdfString(renderPdf(pages, { title: "recibo-venda-3F9A2C" }))
}

describe("receipt PDF", () => {
  it("writes one A4 page (595.28 × 841.89 pt) per page of the receipt", () => {
    const pdf = pdfOf(saleWith(90))
    const boxes = mediaBoxes(pdf)

    expect(pdf.startsWith("%PDF-")).toBe(true)
    expect(boxes.length).toBe(pagesOf(saleWith(90)).length)
    for (const [, , boxWidth, boxHeight] of boxes) {
      expect(boxWidth).toBeCloseTo(595.28, 2)
      expect(boxHeight).toBeCloseTo(841.89, 2)
    }
  })

  it("prints the text, accents and the total", () => {
    const [page] = contents(pdfOf(fiadoSale()))

    expect(page).toContain("(Ana Cosméticos) Tj")
    expect(page).toContain("(Recibo de venda nº 3F9A2C) Tj")
    expect(page).toContain("(Total) Tj")
    expect(page).toContain("(R$ 330,00) Tj")
    expect(page).toContain("(Falta pagar) Tj")
  })
})

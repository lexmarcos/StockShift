import { describe, expect, it } from "vitest"

import {
  fiadoSale,
  MARIA_PAYMENT,
  mariaAccount,
  soldUnit,
} from "@/testing/receipt-fixtures"
import type { AllocationView, InstallmentView, Sale } from "@/types/api"

import { paymentReceipt } from "./receipt-payment"
import { saleReceipt } from "./receipt-sale"
import { receiptText } from "./receipt-text"
import {
  receiptWhatsappLink,
  WHATSAPP_URL_MAX,
  whatsappLink,
} from "./receipt-whatsapp"

const COMPANY = "Ana Cosméticos"

function messageOf(link: string): string {
  return new URL(link).searchParams.get("text") ?? ""
}

describe("whatsappLink", () => {
  it("opens the customer's chat: Brazil's 55 before the stored digits", () => {
    expect(whatsappLink("Oi", "84998765432")).toBe(
      "https://wa.me/5584998765432?text=Oi"
    )
    expect(whatsappLink("Oi", "8433211234")).toBe(
      "https://wa.me/558433211234?text=Oi"
    )
  })

  it("lets her pick the contact without a phone (or with one that isn't digits)", () => {
    expect(whatsappLink("Oi", null)).toBe("https://wa.me/?text=Oi")
    expect(whatsappLink("Oi", "(84) 99876-5432")).toBe("https://wa.me/?text=Oi")
  })

  it("encodes the message whole: line breaks, accents, & # ? and +", () => {
    const text = "*Loção* & Co #1?\nR$ 1+1"

    const link = whatsappLink(text, null)

    expect(link).toBe(
      "https://wa.me/?text=*Lo%C3%A7%C3%A3o*%20%26%20Co%20%231%3F%0AR%24%201%2B1"
    )
    expect(new URL(link).searchParams.get("text")).toBe(text)
  })
})

/** `count` different products at R$ 10,00 each, on fiado in 12 late installments. */
function bigFiadoSale(count: number, name: (at: number) => string): Sale {
  const lines = Array.from({ length: count }, (_, at) =>
    soldUnit(`U${at}`, name(at), "Edição limitada 100 ml", 1000)
  )
  const installments: InstallmentView[] = Array.from(
    { length: 12 },
    (_, at) => ({
      number: at + 1,
      due_on: `2027-${String(at + 1).padStart(2, "0")}-10`,
      amount_cents: (count * 1000) / 12,
      paid_cents: 0,
      state: "late",
      days_late: 123,
    })
  )
  const total = count * 1000
  return fiadoSale({
    customer: { id: "c", name: "Maria Aparecida dos Santos Conceição Araújo" },
    lines,
    subtotal_cents: total,
    discount_cents: 0,
    total_cents: total,
    payments: [{ method: "fiado", amount_cents: total }],
    fiado: {
      amount_cents: total,
      paid_cents: 0,
      open_cents: total,
      installments,
    },
  })
}

describe("receiptWhatsappLink", () => {
  it("sends a usual sale's message whole", () => {
    const receipt = saleReceipt(fiadoSale(), COMPANY)

    const link = receiptWhatsappLink(receipt, "84998765432")

    expect(link.startsWith("https://wa.me/5584998765432?text=")).toBe(true)
    expect(messageOf(link)).toBe(receiptText(receipt))
  })

  it("shortens a long sale to fit, keeping totals, installments and what is owed", () => {
    const sale = bigFiadoSale(60, (at) => `Perfume Ação Ãmbar Número ${at}`)
    const receipt = saleReceipt(sale, "Cosméticos da Conceição Araújo Ltda.")

    const link = receiptWhatsappLink(receipt, "84998765432")
    const message = messageOf(link)

    expect(receiptText(receipt).length).toBeGreaterThan(message.length)
    expect(link.length).toBeLessThanOrEqual(WHATSAPP_URL_MAX)
    expect(message).toContain("*Total: R$ 600,00*")
    expect(message).toContain("Fiado: R$ 600,00")
    expect(message).toContain("Parcela 12 de 12: R$ 50,00")
    expect(message).toContain("*Falta pagar: R$ 600,00*")
  })

  it("names fewer items before dropping them, and says how much the rest is", () => {
    const sale = fiadoSale({
      lines: Array.from({ length: 30 }, (_, at) =>
        soldUnit(`U${at}`, `Batom ${at}`, "Edição limitada 100 ml", 1000)
      ),
      subtotal_cents: 30_000,
      discount_cents: 0,
      total_cents: 30_000,
      payments: [{ method: "pix", amount_cents: 30_000 }],
      fiado: null,
    })

    const message = messageOf(
      receiptWhatsappLink(saleReceipt(sale, COMPANY), null)
    )

    expect(message).toContain("Batom 0 · Edição limita…: R$ 10,00")
    expect(message).toContain("e mais 22 itens: R$ 220,00")
    expect(message).toContain("*Total: R$ 300,00*")
  })

  it("never splits an emoji when cutting names", () => {
    const sale = bigFiadoSale(60, () => `${"🌸".repeat(40)} Ekos`)

    // A lone surrogate would make encodeURIComponent throw a URIError.
    expect(() =>
      receiptWhatsappLink(saleReceipt(sale, COMPANY), null)
    ).not.toThrow()
  })

  it("fits a payment that settled two whole 12-installment sales", () => {
    const allocations: AllocationView[] = Array.from(
      { length: 24 },
      (_, at) => ({
        sale_id:
          at < 12
            ? "01939f6e-0000-7000-8000-0000003f9a2c"
            : "01939f6e-0000-7000-8000-000000b1c2d3",
        number: (at % 12) + 1,
        due_on: `2027-${String((at % 12) + 1).padStart(2, "0")}-10`,
        amount_cents: 12_345,
      })
    )
    const payment = { ...MARIA_PAYMENT, amount_cents: 24 * 12_345, allocations }
    const receipt = paymentReceipt(payment, mariaAccount(true), {
      company: "Cosméticos da Conceição Araújo Ltda.",
      today: "2027-01-15",
      stores: ["Natal", "Janduís"],
    })

    const link = receiptWhatsappLink(receipt, "84998765432")
    const message = messageOf(link)

    expect(link.length).toBeLessThanOrEqual(WHATSAPP_URL_MAX)
    expect(message).toContain("*Valor recebido: R$ 2.962,80*")
    expect(message).toContain(
      "Parcela 10 da venda nº 3F9A2C: R$ 123,45 (vencimento 10/10/2027)\ne mais 14 parcelas\n"
    )
    expect(message).toContain(
      "*Saldo do fiado (Natal e Janduís) em 15/01/2027: R$ 150,00*"
    )
  })
})

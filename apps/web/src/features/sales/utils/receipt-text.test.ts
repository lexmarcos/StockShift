import { describe, expect, it } from "vitest"

import {
  fiadoSale,
  MARIA_PAYMENT,
  mariaAccount,
  soldUnit,
} from "@/testing/receipt-fixtures"

import {
  groupItems,
  saleReference,
  storeWords,
  type ReceiptDocument,
} from "./receipt-model"
import { balanceAfter, balanceLabel, paymentReceipt } from "./receipt-payment"
import { saleReceipt } from "./receipt-sale"
import { clip, receiptText, WHOLE_TEXT } from "./receipt-text"

const COMPANY = "Ana Cosméticos"

const FIADO_SALE_TEXT = `*Ana Cosméticos*
Loja Natal
Recibo de venda nº 3F9A2C
10/12/2026, 14:32
Cliente: Maria Souza

2x Kaiak · 100 ml: R$ 279,80
Hidratante Tododia Ameixa · 400 ml: R$ 54,90

Subtotal: R$ 334,70
Desconto: -R$ 4,70
*Total: R$ 330,00*

*Pagamento*
Pix: R$ 30,00
Fiado: R$ 300,00 (em 3 parcelas)

*Parcelas do fiado*
Parcela 1 de 3: R$ 100,00 (vencimento 10/01/2027 · Em aberto)
Parcela 2 de 3: R$ 100,00 (vencimento 10/02/2027 · Em aberto)
Parcela 3 de 3: R$ 100,00 (vencimento 10/03/2027 · Em aberto)

*Falta pagar: R$ 300,00*`

describe("saleReference", () => {
  it("takes the random end of a UUIDv7, in capitals", () => {
    expect(saleReference("01939f6e-2c4b-7d1a-9e3f-5b8c7a3f9a2c")).toBe("3F9A2C")
  })

  it("tells apart sales made in the same minute (same UUIDv7 start)", () => {
    const first = saleReference("01939f6e-2c4b-7d1a-9e3f-5b8c7a3f9a2c")
    const second = saleReference("01939f6e-2c4b-7e02-8a11-04d2e61b77f0")

    expect(first).not.toBe(second)
  })

  it("keeps only letters and digits of other ids", () => {
    expect(saleReference("sale-a")).toBe("SALEA")
  })
})

describe("storeWords", () => {
  it("says 'Loja' once", () => {
    expect(storeWords("Natal")).toBe("Loja Natal")
    expect(storeWords("Loja Centro")).toBe("Loja Centro")
  })
})

describe("groupItems", () => {
  it("joins units of one variant at one price, in the order first read", () => {
    const lines = [
      soldUnit("A", "Kaiak", "100 ml", 13_990),
      soldUnit("B", "Sabonete", null, 990),
      soldUnit("C", "Kaiak", "100 ml", 13_990),
      soldUnit("D", "Kaiak", "100 ml", 12_000),
    ]

    expect(groupItems(lines)).toEqual([
      {
        name: "Kaiak · 100 ml",
        quantity: 2,
        unitCents: 13_990,
        totalCents: 27_980,
      },
      { name: "Sabonete", quantity: 1, unitCents: 990, totalCents: 990 },
      {
        name: "Kaiak · 100 ml",
        quantity: 1,
        unitCents: 12_000,
        totalCents: 12_000,
      },
    ])
  })
})

describe("receiptText of a sale", () => {
  it("says the sale, its payments, installments and what is owed", () => {
    expect(receiptText(saleReceipt(fiadoSale(), COMPANY))).toBe(FIADO_SALE_TEXT)
  })

  it("never shows cost, profit, unit codes, lots, the note or the seller", () => {
    const text = receiptText(saleReceipt(fiadoSale(), COMPANY))

    for (const hidden of ["77,77", "233,31", "96,69", "Custo", "Lucro"])
      expect(text).not.toContain(hidden)
    for (const hidden of ["7K3QX9M", "KA77", "Entregar", "Ana\n"])
      expect(text).not.toContain(hidden)
  })

  it("shows only the total without a discount, and no fiado block without fiado", () => {
    const sale = fiadoSale({
      customer: null,
      lines: [soldUnit("A", "Sabonete", null, 990)],
      subtotal_cents: 990,
      discount_cents: 0,
      total_cents: 990,
      payments: [{ method: "debit_card", amount_cents: 990 }],
      fiado: null,
    })

    expect(receiptText(saleReceipt(sale, COMPANY))).toBe(
      [
        "*Ana Cosméticos*\nLoja Natal\nRecibo de venda nº 3F9A2C\n10/12/2026, 14:32",
        "Sabonete: R$ 9,90",
        "*Total: R$ 9,90*",
        "*Pagamento*\nCartão de débito: R$ 9,90",
      ].join("\n\n")
    )
  })

  it("says when the discount covered everything", () => {
    const sale = fiadoSale({
      lines: [soldUnit("A", "Sabonete", null, 990)],
      subtotal_cents: 990,
      discount_cents: 990,
      total_cents: 0,
      payments: [],
      fiado: null,
    })

    expect(receiptText(saleReceipt(sale, COMPANY))).toContain(
      "*Pagamento*\nNada a receber: o desconto cobriu a venda toda."
    )
  })

  it("says paid and late installments as the API sends them", () => {
    const sale = fiadoSale()
    const [first, second, third] = sale.fiado?.installments ?? []
    if (!first || !second || !third) throw new Error("fixture changed")
    sale.fiado = {
      amount_cents: 30_000,
      paid_cents: 12_500,
      open_cents: 17_500,
      installments: [
        { ...first, paid_cents: 10_000, state: "paid" },
        { ...second, paid_cents: 2500, state: "late", days_late: 12 },
        third,
      ],
    }

    const text = receiptText(saleReceipt(sale, COMPANY))

    expect(text).toContain(
      "Parcela 1 de 3: R$ 100,00 (vencimento 10/01/2027 · Paga)"
    )
    expect(text).toContain(
      "Parcela 2 de 3: R$ 100,00 (vencimento 10/02/2027 · Atrasada há 12 dias · pago R$ 25,00)"
    )
    expect(text).toContain(
      "Já pago do fiado: R$ 125,00\n*Falta pagar: R$ 175,00*"
    )
  })

  it("writes money with plain spaces and names on one line", () => {
    const sale = fiadoSale({ customer: { id: "c", name: "Maria\n  Souza" } })

    const text = receiptText(saleReceipt(sale, COMPANY))

    expect(text).not.toContain(" ")
    expect(text).toContain("Cliente: Maria Souza\n")
  })
})

describe("receiptText shortened", () => {
  const receipt: ReceiptDocument = saleReceipt(fiadoSale(), COMPANY)

  it("cuts item names and summarizes the items after the first ones", () => {
    const text = receiptText(receipt, {
      ...WHOLE_TEXT,
      itemName: 10,
      itemsShown: 1,
    })

    expect(text).toContain("2x Kaiak · 1…: R$ 279,80\ne mais 1 item: R$ 54,90")
  })

  it("can say only how many items, and drop the rows' small lines", () => {
    const text = receiptText(receipt, {
      itemName: null,
      itemsShown: 0,
      heading: 5,
      notes: false,
      rowsShown: null,
    })

    expect(text).toContain("*Ana…*\nLoja…")
    expect(text).toContain("\n\n3 itens: R$ 334,70\n\n")
    expect(text).toContain("Parcela 1 de 3: R$ 100,00\n")
    expect(text).toContain("*Total: R$ 330,00*")
    expect(text).toContain("*Falta pagar: R$ 300,00*")
  })
})

describe("clip", () => {
  it("counts characters, never splitting an emoji", () => {
    expect(clip("🌸🌸🌸 Ekos", 3)).toBe("🌸🌸…")
    expect(clip("Ekos", 4)).toBe("Ekos")
  })
})

describe("payment receipt", () => {
  const context = { company: COMPANY, today: "2027-01-15", stores: ["Natal"] }

  it("says what was received, what it settled and the balance left", () => {
    const text = receiptText(
      paymentReceipt(MARIA_PAYMENT, mariaAccount(true), context)
    )

    expect(text).toBe(`*Ana Cosméticos*
Loja Natal
Recibo de pagamento nº 00B7E1
15/01/2027, 10:05
Cliente: Maria Souza

*Valor recebido: R$ 150,00*
Forma de pagamento: Dinheiro

*Referente a*
Parcela 1 de 3 da venda nº 3F9A2C: R$ 100,00 (vencimento 10/01/2027)
Parcela 2 de 3 da venda nº 3F9A2C: R$ 50,00 (vencimento 10/02/2027 · parte da parcela de R$ 100,00)

*Saldo do fiado (Natal) em 15/01/2027: R$ 150,00*`)
  })

  it("says in how many times a credit card was split", () => {
    const payment = {
      ...MARIA_PAYMENT,
      method: "credit_card" as const,
      card_installments: 2,
    }
    expect(
      receiptText(paymentReceipt(payment, mariaAccount(true), context))
    ).toContain("Forma de pagamento: Cartão de crédito em 2x\n")
  })

  it("says the same balance from the account read before the payment", () => {
    const before = paymentReceipt(MARIA_PAYMENT, mariaAccount(false), context)
    const after = paymentReceipt(MARIA_PAYMENT, mariaAccount(true), context)

    expect(receiptText(before)).toBe(receiptText(after))
    expect(balanceAfter(MARIA_PAYMENT, mariaAccount(false))).toBe(15_000)
  })

  it("never shows the payment's note or who received it", () => {
    const text = receiptText(
      paymentReceipt(MARIA_PAYMENT, mariaAccount(true), context)
    )

    expect(text).not.toContain("balcão")
    expect(text).not.toContain("Ana\n")
  })
})

describe("balanceLabel", () => {
  it("names the stores the balance covers (a seller sees only hers)", () => {
    expect(balanceLabel("2027-01-15", ["Natal"])).toBe(
      "Saldo do fiado (Natal) em 15/01/2027"
    )
    expect(balanceLabel("2027-01-15", ["Janduís", "Natal", "Caicó"])).toBe(
      "Saldo do fiado (Janduís, Natal e Caicó) em 15/01/2027"
    )
    expect(balanceLabel("2027-01-15", [])).toBe("Saldo do fiado em 15/01/2027")
  })
})

import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"

import { aboutCharge, paidSaleId } from "./describe-charge-error"
import { prepareErrorMessage, salesErrorMessage } from "./describe-sales-error"

// The details below are quoted from apps/api: sales-domain `lib.rs`
// (SalesRuleError) and `card_charge.rs`, `app/charge_use.rs`,
// `app/error.rs`, migration 0025.

const api = (status: number, detail: string) =>
  new ApiError(status, detail, null)

describe("card charge refusals in pt-BR", () => {
  it.each([
    [
      409,
      "card charge 0193 can't pay this sale: it wasn't approved yet",
      "A cobrança no InfinitePay ainda está sem resposta. Diga se ela aprovou e finalize de novo.",
    ],
    [
      409,
      "card charge 0193 can't pay this sale: it was declined",
      "Esta cobrança do InfinitePay foi marcada como não aprovada. Cobre de novo ou mude a forma de pagamento.",
    ],
    [
      409,
      "card charge 0193 can't pay this sale: it was refunded",
      "O dinheiro desta cobrança do InfinitePay já foi devolvido. Cobre de novo ou mude a forma de pagamento.",
    ],
    [
      409,
      "card charge 0193 can't pay a sale: it is refunded",
      "O dinheiro desta cobrança do InfinitePay já foi devolvido. Cobre de novo ou mude a forma de pagamento.",
    ],
    [
      409,
      "card charge 0193 can't pay this sale: it already paid sale 0194",
      "Esta cobrança do InfinitePay já pagou outra venda.",
    ],
    [
      409,
      "a card charge of this sale already paid another",
      "Esta cobrança do InfinitePay já pagou outra venda.",
    ],
    [
      409,
      "card charge 0193 can't pay this sale: it was made in another store",
      "Esta cobrança do InfinitePay foi feita em outra loja. Tire-a desta venda e use numa venda daquela loja.",
    ],
    [
      409,
      "card charge 0193 can't be refunded: it paid sale 0194",
      "Esta cobrança do InfinitePay já pagou outra venda.",
    ],
    [
      409,
      "card charge 0193 can't be approved: it was already refunded",
      "O dinheiro desta cobrança já foi devolvido.",
    ],
    [
      409,
      "card charge 0193 can't be refunded: it was never approved",
      "Esta cobrança não está como aprovada: não há o que devolver.",
    ],
    [
      422,
      "payments[0] is debit_card of 15990 cents, but card charge 0193 was credit_card of 15990 cents",
      "A cobrança no InfinitePay foi de R$\u00a0159,90 no cartão de crédito. Confira o pagamento e tente de novo.",
    ],
    [
      422,
      "payments[1].charge_id 0193 is already on another row",
      "A mesma cobrança do InfinitePay está em dois pagamentos. Tire um deles.",
    ],
    [
      422,
      "amount_cents must be >= 100 (at least 100 per installment, 1 asked), got 99",
      "O InfinitePay só cobra a partir de R$ 1,00.",
    ],
    [
      422,
      "amount_cents must be >= 300 (at least 100 per installment, 3 asked), got 299",
      "Cada parcela tem de ser de R$ 1,00 ou mais. Escolha menos de 3 parcelas.",
    ],
    [
      422,
      "installments must be 1..12 for credit_card, got 13",
      "O InfinitePay parcela de 1 a 12 vezes.",
    ],
    [
      422,
      "installments must be 1..1 for debit_card, got 2",
      "No débito não dá para parcelar.",
    ],
    [
      422,
      'method "pix" can\'t be charged, expected debit_card or credit_card',
      "O InfinitePay só cobra no débito ou no crédito.",
    ],
    [
      404,
      "card charge 0193 not found",
      "Esta cobrança do InfinitePay não foi encontrada nas suas lojas.",
    ],
  ])("%i %s", (status, detail, message) => {
    expect(salesErrorMessage(api(status, detail))).toBe(message)
  })

  it("speaks of the charge when its key was used before", () => {
    const reused = api(
      409,
      "idempotency key 0193 was already used by another request"
    )
    expect(prepareErrorMessage(reused)).toBe(
      "Não deu para preparar a cobrança. Toque em “Continuar” de novo."
    )
  })

  it("finds the sale a charge paid, whichever way it was refused", () => {
    expect(
      paidSaleId(
        api(
          409,
          "card charge 0193 can't pay this sale: it already paid sale 0194"
        )
      )
    ).toBe("0194")
    expect(
      paidSaleId(
        api(409, "card charge 0193 can't be declined: it paid sale 0194")
      )
    ).toBe("0194")
    expect(paidSaleId(api(409, "sale 0194 is already cancelled"))).toBeNull()
  })

  it("tells a charge's refusal from the sale's others", () => {
    expect(
      aboutCharge(
        api(409, "card charge 0193 can't pay this sale: it was declined")
      )
    ).toBe(true)
    expect(
      aboutCharge(api(409, "unit 7K3QX9M can't be sold: already sold"))
    ).toBe(false)
    expect(aboutCharge(api(500, "card charge"))).toBe(false)
  })
})

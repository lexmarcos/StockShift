import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  alreadyCancelled,
  customerErrorField,
  missingUnit,
  phoneTaken,
  refusalWords,
  saleUnitConflict,
  salesErrorMessage,
  serverTotal,
} from "./describe-sales-error"

// The details below are quoted from apps/api: sales `app/error.rs`,
// `domain/src/lib.rs`, inventory `domain/src/status.rs` and
// `app/selling.rs`, migrations 0014 and 0021.

const api = (status: number, detail: string) =>
  new ApiError(status, detail, null)

describe("refusalWords", () => {
  it.each([
    ["already sold", "já foi vendida"],
    ["already written off", "já foi baixada"],
    ["in another store", "está em outra loja"],
    ["in transit between stores", "está em transferência"],
    ["expired on 2026-12-01", "venceu em 01/12/2026"],
    ["something new", "não pode ser vendida agora"],
  ])("%s → %s", (refusal, words) => {
    expect(refusalWords(refusal)).toBe(words)
  })
})

describe("salesErrorMessage", () => {
  it("names the unit a sale refused and why", () => {
    const error = api(409, "unit 7K3QX9M can't be sold: expired on 2026-12-01")
    expect(saleUnitConflict(error)).toEqual({
      code: "7K3QX9M",
      why: "venceu em 01/12/2026",
    })
    expect(salesErrorMessage(error)).toBe(
      "A unidade 7K3QX9M venceu em 01/12/2026."
    )
  })

  it("says which label wasn't found", () => {
    const error = api(404, "unit 7K3QX9M not found")
    expect(missingUnit(error)).toBe("7K3QX9M")
    expect(salesErrorMessage(error)).toMatch(
      /^Nenhuma unidade com a etiqueta 7K3QX9M/
    )
  })

  it("reads the server's total when a price changed", () => {
    const error = api(
      422,
      "payments add up to 6990 cents but the total is 7490 cents"
    )
    expect(serverTotal(error)).toBe(7490)
    expect(salesErrorMessage(error)).toBe(
      "O total da venda agora é R$\u00a074,90: algum preço mudou desde a leitura. Confira os itens e o pagamento."
    )
  })

  it.each([
    [409, "sale 0193 is already cancelled", "Esta venda já foi cancelada."],
    [
      409,
      "customer 0193 is archived; unarchive them to sell to them",
      "Este cliente está arquivado. Reative o cadastro dele em Clientes ou escolha outro.",
    ],
    [
      422,
      "refunds add up to 9000 cents but 13980 cents were received",
      "A devolução tem de somar R$\u00a0139,80, o que foi recebido.",
    ],
    [
      422,
      "discount of 6000 cents is more than the subtotal of 5000 cents",
      "O desconto passa do subtotal (R$\u00a050,00). Diminua o desconto.",
    ],
    [
      422,
      "payments[0].card_installments is required for a credit_card payment made on another card machine: 1..12 (1 = paid at once)",
      "Confira em quantas vezes foi o cartão de crédito (de 1 a 12) e tente de novo.",
    ],
    [
      422,
      "sold_on is 2026-12-26; it must be between 2026-10-26 (60 days back) and 2026-12-25 (today)",
      "Escolha uma data entre 26/10/2026 e 25/12/2026.",
    ],
    [
      422,
      'received_on "25/12/2026" is not a date in YYYY-MM-DD form',
      "Escolha a data.",
    ],
    [
      422,
      "a payment of 1001 cents on 2026-11-30 is more than the 1000 cents owed of sales made until then",
      "Das vendas e dívidas antigas até 30/11/2026, falta pagar R$\u00a010,00. Confira a data ou receba no máximo isso.",
    ],
    [
      422,
      "fiado needs a customer: set customer_id",
      "Fiado precisa de cliente: escolha quem vai pagar depois.",
    ],
    [
      409,
      "store 0193 is archived; unarchive it before adding stock",
      "A loja desta venda está arquivada. Reative a loja em Conta › Lojas para cancelar a venda.",
    ],
    [
      404,
      "customer 0193 not found",
      "Este cliente não foi encontrado. Escolha outro cliente.",
    ],
    [
      404,
      "sale 0193 not found",
      "Não encontrado. Pode ter sido removido, ou é de uma loja que você não acessa.",
    ],
    [
      403,
      "missing permission sales.cancel",
      "Você não tem permissão para isso. Peça a quem administra a conta.",
    ],
  ])("%i %s", (status, detail, message) => {
    expect(salesErrorMessage(api(status, detail))).toBe(message)
  })

  it("never shows the English detail of something unknown", () => {
    expect(salesErrorMessage(api(409, "something new happened"))).toBe(
      "O servidor não conseguiu responder. Tente de novo em instantes."
    )
    expect(
      salesErrorMessage(new NetworkError("/sales", new TypeError()))
    ).toMatch(/^Sem conexão/)
  })
})

describe("customer errors", () => {
  it("puts a taken phone and a bad name on their fields", () => {
    const taken = api(
      409,
      "phone 84998765432 already belongs to another customer; search by it to find them"
    )
    expect(phoneTaken(taken)).toBe("84998765432")
    expect(customerErrorField(taken)).toBe("phone")
    expect(salesErrorMessage(taken)).toBe(
      "O telefone (84) 99876-5432 já é de outro cliente."
    )
    const blank = api(422, 'name " " is invalid: must not be blank')
    expect(customerErrorField(blank)).toBe("name")
    expect(salesErrorMessage(blank)).toBe("Escreva o nome do cliente.")
    expect(
      customerErrorField(
        api(
          422,
          'phone "123" is invalid: expected a Brazilian number, area code + 8 digits (landline starting 2-5) or 9 digits (mobile starting with 9), optionally with +55'
        )
      )
    ).toBe("phone")
  })
})

describe("alreadyCancelled", () => {
  it("is only the 409 for a sale cancelled before", () => {
    expect(alreadyCancelled(api(409, "sale 0193 is already cancelled"))).toBe(
      true
    )
    expect(
      alreadyCancelled(api(409, "unit X can't be sold: already sold"))
    ).toBe(false)
  })
})

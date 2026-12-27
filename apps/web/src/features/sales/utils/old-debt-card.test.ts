import { describe, expect, it } from "vitest"

import { cardData, cardFile } from "@/testing/old-debt-fixtures"

import {
  cardLines,
  cardSum,
  questionWords,
  readCard,
  readCardFile,
  runningBalances,
} from "./old-debt-card"

const TODAY = "2026-12-27"

function read(data: unknown) {
  return readCard(JSON.stringify(data), TODAY)
}

function refusalOf(data: unknown) {
  const reading = read(data)
  if (reading.ok) throw new Error("expected the card to be refused")
  const reason = reading.refusal.reason.replace(/\s/g, " ")
  return { ...reading.refusal, reason }
}

const [purchase, payment] = cardData().lines
if (!purchase || !payment) throw new Error("the fixture card has two lines")

describe("readCard", () => {
  it("reads a confirmed card whose numbers add up", () => {
    expect(read(cardData())).toEqual({ ok: true, card: cardData() })
  })

  it.each(["{", "[]", "null", "12", '{"nome":"Rita"}'])(
    "refuses %s: not a card",
    (text) => {
      expect(readCard(text, TODAY)).toEqual({
        ok: false,
        refusal: {
          reason:
            "Este arquivo não é uma ficha. Escolha o arquivo .json de uma ficha.",
          details: [],
        },
      })
    }
  )

  it("refuses another version, before anything else", () => {
    expect(refusalOf({ version: 2 }).reason).toBe(
      "Esta ficha é da versão 2, e o app só lê a versão 1. Gere o arquivo de novo na versão 1."
    )
    expect(refusalOf({ version: "1" }).reason).toMatch(/de outra versão/)
  })

  it("says what is out of the format, by line", () => {
    const card = cardData({
      lines: [{ ...purchase, amount_cents: 0 }, payment],
    })
    expect(refusalOf({ ...card, cor: "azul" })).toEqual({
      reason:
        "Esta ficha está fora do formato da versão 1. Corrija o arquivo e escolha de novo. O que conferir:",
      details: ["Linha 1: valor", "Campo que não existe no formato: cor"],
    })
  })

  it.each([
    ["a day that doesn't exist", { balance_date: "2026-02-30" }],
    [
      "a phone with punctuation",
      { customer: { name: "Rita", phone: "(84) 99111-2222" } },
    ],
    ["a line break in a text", { store: "Natal\nCentro" }],
    [
      "a question about a missing line",
      { questions: [{ text: "?", line: 3, blocks: false }] },
    ],
    [
      "a subtotal of a missing line",
      { written_balances: [{ after_line: 3, amount_cents: 1 }] },
    ],
    [
      "a doubtful line nobody asked about",
      { lines: [{ ...purchase, confidence: "low" as const }, payment] },
    ],
  ])("refuses %s", (_, change) => {
    expect(refusalOf(cardData(change)).reason).toMatch(/fora do formato/)
  })

  it("refuses a sum that doesn't match", () => {
    expect(refusalOf(cardData({ balance_cents: 14_000 })).reason).toBe(
      "A soma desta ficha não fecha: o saldo diz R$ 140,00, mas as linhas somam R$ 150,00. Corrija o arquivo e escolha de novo."
    )
  })

  it("lists the questions that block a card in review", () => {
    const questions = [
      { text: "É 120 ou 170?", line: 1, blocks: true },
      { text: "Que dia foi?", line: 2, blocks: false },
    ]
    const review = cardData({ status: "needs_review", questions })
    expect(refusalOf(review)).toEqual({
      reason:
        "Esta ficha ainda não foi confirmada. Falta responder no arquivo:",
      details: ["Linha 1: É 120 ou 170?"],
    })
    expect(refusalOf(cardData({ questions })).details).toHaveLength(1)
    expect(
      refusalOf(cardData({ status: "needs_review", questions: [] })).reason
    ).toMatch(/Confira e confirme o arquivo/)
  })

  it("refuses a settled card and one the store owes", () => {
    const paidOff = { ...payment, amount_cents: 16_000 }
    expect(
      refusalOf(cardData({ lines: [purchase, paidOff], balance_cents: 0 }))
        .reason
    ).toMatch(/^Esta ficha está quitada/)
    const overpaid = { ...payment, amount_cents: 17_000 }
    expect(
      refusalOf(cardData({ lines: [purchase, overpaid], balance_cents: -1000 }))
        .reason
    ).toMatch(/quem deve é a loja/)
  })

  it.each([
    [{ balance_date: "2026-12-28" }, /ainda não chegou/],
    [{ balance_date: "2026-02-09" }, /^A linha 1 é de 10\/02\/2026, depois/],
    [{ due_on: "2032-01-01" }, /passa do limite, 27\/12\/2031/],
  ])("refuses the days %o", (change, reason) => {
    expect(refusalOf(cardData(change)).reason).toMatch(reason)
  })
})

describe("readCardFile", () => {
  it("reads a chosen file, and refuses one far too big unread", async () => {
    expect((await readCardFile(cardFile(cardData()), TODAY)).ok).toBe(true)
    const huge = cardFile(" ".repeat(1_000_001))
    expect((await readCardFile(huge, TODAY)).ok).toBe(false)
  })

  it("says when the file can't be opened", async () => {
    const file = cardFile("{}")
    file.text = () => Promise.reject(new Error("gone"))
    expect(await readCardFile(file, TODAY)).toMatchObject({
      refusal: { reason: "Não deu para abrir o arquivo. Escolha de novo." },
    })
  })
})

describe("a card's numbers and words", () => {
  it("adds up line by line", () => {
    const { opening_cents, lines } = cardData()
    expect(runningBalances(opening_cents, lines)).toEqual([16_000, 15_000])
    expect(cardSum({ opening_cents, lines })).toBe(15_000)
    expect(cardSum({ opening_cents: 700, lines: [] })).toBe(700)
  })

  it("names the line a question is about", () => {
    const question = { text: "Que dia?", blocks: false }
    expect(questionWords({ ...question, line: 2 })).toBe("Linha 2: Que dia?")
    expect(questionWords({ ...question, line: null })).toBe("Que dia?")
  })

  it("sends only what the API keeps of a line", () => {
    expect(cardLines(cardData())[0]).toEqual({
      kind: "purchase",
      amount_cents: 12_000,
      happened_on: "2026-02-10",
      description: "Kit de banho",
    })
  })
})

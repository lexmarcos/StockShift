import { describe, expect, it } from "vitest"

import { readChargeReturn } from "@/features/sales/utils/charge-return"

import { returnText } from "./result-text"
import { readTestReturn } from "./return-reading"
import { newTestOrderId, readTestOrderId, SCENARIOS } from "./scenarios"

const NSU = "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a"
const ORDER_ID = "teste-debnao-2-k7pq"
const WHO = {
  user_id: "user-secret",
  access_id: "77",
  handle: "loja-da-maria",
  merchant_document: "12345678000199",
}

function read(fields: Record<string, string> | [string, string][]) {
  return readTestReturn(`?${new URLSearchParams(fields).toString()}`)
}

/** The page and the copied text both come only from the reading. */
function everythingShown(reading: ReturnType<typeof readTestReturn>): string {
  const at = "2026-12-27T23:14:05Z"
  return `${JSON.stringify(reading)}\n${returnText({ id: "1", at, where: "iPhone · navegador", reading })}`
}

describe("the test's order_id", () => {
  it.each(SCENARIOS.map(({ code }) => code))(
    "%s says which try it was and is never a real charge's reference",
    (code) => {
      const orderId = newTestOrderId(code, 999)

      expect(orderId.length).toBeLessThanOrEqual(22)
      expect(orderId.startsWith("ss-")).toBe(false)
      expect(readTestOrderId(orderId)).toMatchObject({
        scenario: { code },
        attempt: 999,
      })
      // Our real return page: nothing recognized, nothing to send.
      expect(
        readChargeReturn(`?order_id=${orderId}&nsu=${NSU}&aut=QDSLRR`)
      ).toMatchObject({ orderRef: null, request: null })
    }
  )

  it.each([
    "ss-2222222222222222222",
    "teste-outro1-1-k7pq",
    "teste-debnao-0-k7pq",
    " teste-debnao-1-k7pq",
    "teste-debnao-1-k7pq\n",
  ])("reads no try from %j", (orderId) => {
    expect(readTestOrderId(orderId)).toBeNull()
  })
})

describe("readTestReturn", () => {
  it("lists a complete return in its order, saying only “veio” of who charged", () => {
    const reading = read({
      ...WHO,
      order_id: ORDER_ID,
      nsu: NSU,
      aut: "QDSLRR",
      card_brand: "visa",
    })

    expect(reading).toEqual({
      fields: [
        { name: "user_id", says: "veio" },
        { name: "access_id", says: "veio" },
        { name: "handle", says: "veio" },
        { name: "merchant_document", says: "veio" },
        { name: "order_id", says: ORDER_ID },
        { name: "nsu", says: NSU },
        { name: "aut", says: "QDSLRR" },
        { name: "card_brand", says: "visa" },
      ],
      missing: [],
      warned: false,
      title: "Recusado no débito · tentativa 2",
      testOrderId: ORDER_ID,
      realCharge: false,
    })
  })

  it("says nothing came when nothing did", () => {
    const reading = readTestReturn("")

    expect(reading.fields).toEqual([])
    expect(reading.missing).toHaveLength(8)
    expect(reading.title).toBe("Teste não reconhecido")
    expect(everythingShown(reading)).toContain("Nenhum campo veio")
  })

  it("tells an empty field from a missing one", () => {
    const reading = read({ order_id: ORDER_ID, nsu: "", handle: "" })

    expect(reading.fields.slice(1)).toEqual([
      { name: "nsu", says: "veio vazio" },
      { name: "handle", says: "veio vazio" },
    ])
    expect(reading.missing).not.toContain("nsu")
    expect(reading.missing).toContain("aut")
  })

  it("shows the warning whole, without what says who charged", () => {
    const { fields, warned } = read({
      ...WHO,
      warning:
        "Falta amount. conta 77, LOJA-DA-MARIA, user_id=abc9, doc 123.456.789-09, ana@loja.com",
    })

    expect(warned).toBe(true)
    expect(fields.at(-1)?.says).toBe(
      "Falta amount. conta [escondido], [escondido], user_id=[escondido], doc [escondido], [escondido]"
    )
  })

  it("keeps repeated fields apart, and picks no try when they disagree", () => {
    const reading = read([
      ["order_id", ORDER_ID],
      ["order_id", "teste-credok-1-abcd"],
      ["nsu", NSU],
      ["nsu", "outro"],
      ["handle", "loja-um"],
      ["handle", "loja-dois"],
    ])

    expect(reading.fields).toEqual([
      { name: "order_id", says: ORDER_ID },
      { name: "order_id (2ª vez)", says: "teste-credok-1-abcd" },
      { name: "nsu", says: NSU },
      { name: "nsu (2ª vez)", says: "outro" },
      { name: "handle", says: "veio" },
      { name: "handle (2ª vez)", says: "veio" },
    ])
    expect(reading.testOrderId).toBeNull()
  })

  it("doesn't show a real charge's reference, and says it is one", () => {
    const reading = read({ order_id: "ss-2222222222222222222", nsu: NSU })

    expect(reading.realCharge).toBe(true)
    expect(reading.testOrderId).toBeNull()
    expect(everythingShown(reading)).not.toContain("ss-2222222222222222222")
  })

  it.each([
    ["status", "declined", "declined"],
    [
      "error_message",
      "Transação negada pelo banco",
      "Transação negada pelo banco",
    ],
    ["code", "51", "51"],
    ["qualquer", "true", "true"],
    ["transaction_nsu", NSU, "igual a nsu"],
    ["qualquer", "Maria", "veio, valor escondido (5 caracteres)"],
    [
      "error_message",
      "cpf 12345678909",
      "veio, valor escondido (15 caracteres)",
    ],
    ["status", "loja-da-maria", "veio, valor escondido (13 caracteres)"],
    ["user_name", "ok", "veio, valor escondido (2 caracteres)"],
    ["merchantDocument", "1", "veio"],
  ])("of an unknown field, %s=%s says “%s”", (name, value, says) => {
    const { fields } = read({ ...WHO, nsu: NSU, [name]: value })

    expect(fields.at(-1)).toEqual({ name, says })
  })

  it("never lets out who charged, wherever it turns up", () => {
    const reading = read([
      ...Object.entries(WHO),
      ["order_id", `${ORDER_ID}&user_id=other-secret`],
      ["nsu", "x-user-secret"],
      ["aut", "loja-da-maria"],
      ["loja-da-maria", "1"],
      ["12345678000199", ""],
      ["status", "user-secret"],
      [
        "warning",
        "user%2Dsecret %2575ser-secret user%5Fid%3Dabc-secret 12.345.678/0001-99",
      ],
    ])
    const shown = everythingShown(reading)

    for (const secret of [
      "secret",
      "loja-da-maria",
      "12345678000199",
      "0001-99",
    ])
      expect(shown).not.toContain(secret)
  })

  it("keeps hostile values as short, visible text on their own line", () => {
    const reading = read({
      order_id: ORDER_ID,
      aut: "<img src=x onerror=alert(1)>",
      warning: `a\nFaltou: nada\u202e\u200b${"x".repeat(2000)}`,
      "<script>": "1",
    })
    const text = returnText({
      id: "1",
      at: "2026-12-27T23:14:05Z",
      where: "",
      reading,
    })

    expect(reading.fields[1]?.says).toBe("<img src=x onerror=alert(1)>")
    expect(reading.fields[3]?.name).toBe("(nome estranho, 8 caracteres)")
    expect(reading.fields[2]?.says).toContain(
      "a\\u000aFaltou: nada\\u202e\\u200b"
    )
    expect(reading.fields[2]?.says.length).toBeLessThan(560)
    expect(text.match(/^Faltou:/gm)).toHaveLength(1)
  })

  it("survives a broken encoding and a flood of fields", () => {
    const flood = Array.from({ length: 500 }, (_, i) => `f${i}=%E0%A4%A`)

    const { fields } = readTestReturn(`?order_id=%&${flood.join("&")}`)

    expect(fields).toHaveLength(41)
    expect(fields.at(-1)).toEqual({ name: "(e mais)", says: "461 campos" })
  })

  it("also reads what came after the #", () => {
    const { fields } = readTestReturn(`?order_id=${ORDER_ID}`, "#aut=QDSLRR")

    expect(fields.at(-1)).toEqual({ name: "aut", says: "QDSLRR" })
  })
})

// Temporary (see test-start.tsx): what is tried on a real phone, and the
// `order_id` that says which try came back.

/** The amount of every test: InfinitePay's minimum. */
export const TEST_AMOUNT_CENTS = 100

type ScenarioInfo = {
  code: string
  name: string
  method: "credit_card" | "debit_card"
  how: string
}

export const SCENARIOS = [
  {
    code: "credok",
    name: "Aprovado no crédito",
    method: "credit_card",
    how: "Aproxime um cartão que funcione. É uma cobrança de verdade de R$ 1,00: devolva depois, no app do InfinitePay.",
  },
  {
    code: "debnao",
    name: "Recusado no débito",
    method: "debit_card",
    how: "Sugestão: bloqueie o cartão por um momento no app do banco, aproxime e desbloqueie depois.",
  },
  {
    code: "crenao",
    name: "Recusado no crédito",
    method: "credit_card",
    how: "Do mesmo jeito: com o cartão bloqueado por um momento no app do banco.",
  },
  {
    code: "cancel",
    name: "Cancelado no meio",
    method: "credit_card",
    how: "Quando o InfinitePay pedir o cartão, cancele sem aproximar.",
  },
  {
    code: "afasta",
    name: "Cartão afastado cedo demais",
    method: "credit_card",
    how: "Encoste o cartão e tire logo, antes de terminar a leitura.",
  },
  {
    code: "semnet",
    name: "Sem internet",
    method: "credit_card",
    how: "Com o InfinitePay já aberto na cobrança, ligue o modo avião e aproxime o cartão. Depois desligue e veja em “Suas vendas” se cobrou.",
  },
] as const satisfies readonly ScenarioInfo[]

export type Scenario = (typeof SCENARIOS)[number]
export type ScenarioCode = Scenario["code"]

export type TestTry = { scenario: Scenario; attempt: number }

// "teste-" can never be a real charge's reference, which is "ss-" and 19
// symbols both here (`charge-return.ts`) and in the API (`OrderRef::parse`).
// At most 22 characters, the length InfinitePay's app was seen handling.
const TEST_ORDER_ID = /^teste-([a-z]{6})-([1-9][0-9]{0,2})-[2-9a-km-np-z]{4}$/
const SYMBOLS = "23456789abcdefghijkmnpqrstuvwxyz"

/**
 * The `order_id` of one try. The random end keeps two phones apart.
 *
 * @example newTestOrderId("debnao", 2) // "teste-debnao-2-k7pq"
 */
export function newTestOrderId(code: ScenarioCode, attempt: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  const end = Array.from(bytes, (byte) => SYMBOLS.charAt(byte % 32)).join("")
  return `teste-${code}-${attempt}-${end}`
}

/**
 * Which try an `order_id` names; null when it isn't one of ours.
 *
 * @example readTestOrderId("teste-debnao-2-k7pq")?.attempt // 2
 */
export function readTestOrderId(orderId: string): TestTry | null {
  const [, code, attempt] = TEST_ORDER_ID.exec(orderId) ?? []
  const scenario = SCENARIOS.find((known) => known.code === code)
  return scenario ? { scenario, attempt: Number(attempt) } : null
}

/** @example tryWords(readTestOrderId("teste-debnao-2-k7pq")) // "Recusado no débito · tentativa 2" */
export function tryWords(test: TestTry | null): string {
  return test
    ? `${test.scenario.name} · tentativa ${test.attempt}`
    : "Teste não reconhecido"
}

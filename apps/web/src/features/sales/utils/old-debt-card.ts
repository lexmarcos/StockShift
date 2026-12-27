import { z } from "zod"

import type { OldDebtLineView } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatSignedBrl } from "@/utils/money"

import { formatCardIssues } from "./old-debt-card-words"
import { isOldDebtDay, latestDueOn } from "./old-debt-days"

// A paper card transcribed to a JSON file, contract version 1. The file is
// read in the browser and never sent, stored or logged: only what the API
// asks for leaves the phone, after a review. The rules are the contract's
// own validator's; the balance is recomputed, never believed.

/** The only contract version this app reads. */
export const CARD_VERSION = 1

/** Highest amount of one entry (R$ 1.000.000,00). */
const MAX_ENTRY_CENTS = 100_000_000
const MAX_LINES = 300
const PHONE = /^[1-9]{2}(9\d{8}|[2-5]\d{7})$/

const cents = (min: number) => z.number().int().min(min).max(MAX_ENTRY_CENTS)

/** One line, no spaces around, no control characters (the API refuses them), counted by code points. */
const oneLine = (max: number) =>
  z
    .string()
    .refine(
      (text) =>
        text !== "" &&
        text === text.trim() &&
        !/\p{Cc}/u.test(text) &&
        Array.from(text).length <= max
    )

/** A real day from 2000 on; what is too late is said apart, in words. */
const day = z.string().refine((text) => isOldDebtDay(text, "9999-12-31"))

const lineSchema = z.strictObject({
  kind: z.enum(["purchase", "payment"]),
  amount_cents: cents(1),
  date: day.nullable(),
  written: oneLine(300).nullable(),
  description: oneLine(200).nullable(),
  confidence: z.enum(["high", "medium", "low"]),
})

const questionSchema = z.strictObject({
  text: oneLine(500),
  line: z.number().int().min(1).nullable(),
  blocks: z.boolean(),
})

const cardSchema = z
  .strictObject({
    version: z.literal(CARD_VERSION),
    source_file: oneLine(255),
    status: z.enum(["needs_review", "confirmed"]),
    customer: z.strictObject({
      name: oneLine(120),
      phone: z.string().regex(PHONE).nullable(),
    }),
    store: oneLine(120).nullable(),
    opening_cents: cents(0),
    opening_note: oneLine(200).nullable(),
    lines: z.array(lineSchema).max(MAX_LINES),
    written_balances: z.array(
      z.strictObject({
        after_line: z.number().int().min(0),
        amount_cents: cents(0),
      })
    ),
    balance_cents: z.number().int(),
    balance_date: day,
    due_on: day.nullable(),
    questions: z.array(questionSchema),
  })
  .check((card) => {
    for (const path of brokenReferences(card.value))
      card.issues.push({ code: "custom", path, input: card.value })
  })

type ParsedCard = {
  lines: Array<{ confidence: string }>
  written_balances: Array<{ after_line: number }>
  questions: Array<{ line: number | null }>
}

/** Entries about a line that isn't there, and doubtful lines nobody asked about. */
function brokenReferences(card: ParsedCard): Array<Array<string | number>> {
  const count = card.lines.length
  const asked = new Set(card.questions.map((question) => question.line))
  return [
    ...card.questions.flatMap(({ line }, at) =>
      line !== null && line > count ? [["questions", at, "line"]] : []
    ),
    ...card.written_balances.flatMap(({ after_line }, at) =>
      after_line > count ? [["written_balances", at, "after_line"]] : []
    ),
    ...card.lines.flatMap(({ confidence }, at) =>
      confidence === "low" && !asked.has(at + 1)
        ? [["lines", at, "confidence"]]
        : []
    ),
  ]
}

export type OldDebtCard = z.infer<typeof cardSchema>

/** Why a file can't become a debt, and what to look at in it. */
export type CardRefusal = { reason: string; details: string[] }

export type CardReading =
  | { ok: true; card: OldDebtCard }
  | { ok: false; refusal: CardRefusal }

function refused(reason: string, details: string[] = []): CardReading {
  return { ok: false, refusal: { reason, details } }
}

const NOT_A_CARD =
  "Este arquivo não é uma ficha. Escolha o arquivo .json de uma ficha."

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The file's `version`, or undefined when it isn't a card at all. */
function versionOf(data: unknown): unknown {
  return typeof data === "object" && data !== null && "version" in data
    ? data.version
    : undefined
}

function versionReason(version: unknown): string {
  const which =
    typeof version === "number" ? `da versão ${version}` : "de outra versão"
  return `Esta ficha é ${which}, e o app só lê a versão ${CARD_VERSION}. Gere o arquivo de novo na versão ${CARD_VERSION}.`
}

/**
 * Reads a card file's text on `today` (the company's day): the card, or
 * why it can't be registered, in pt-BR.
 *
 * @example readCard("{", "2026-12-27") // { ok: false, refusal: { reason: "Este arquivo não é uma ficha. …", details: [] } }
 */
export function readCard(text: string, today: string): CardReading {
  const data = parsedJson(text)
  const version = versionOf(data)
  if (version === undefined) return refused(NOT_A_CARD)
  if (version !== CARD_VERSION) return refused(versionReason(version))
  const parsed = cardSchema.safeParse(data)
  if (!parsed.success)
    return refused(
      `Esta ficha está fora do formato da versão ${CARD_VERSION}. Corrija o arquivo e escolha de novo. O que conferir:`,
      formatCardIssues(parsed.error.issues)
    )
  const refusal =
    sumRefusal(parsed.data) ??
    reviewRefusal(parsed.data) ??
    balanceRefusal(parsed.data) ??
    dateRefusal(parsed.data, today)
  return refusal ? { ok: false, refusal } : { ok: true, card: parsed.data }
}

/** Far more than 300 lines take; anything bigger is another kind of file. */
const MAX_FILE_BYTES = 1_000_000

/**
 * `readCard` of a file chosen on this device.
 *
 * @example const reading = await readCardFile(file, companyToday())
 */
export async function readCardFile(
  file: File,
  today: string
): Promise<CardReading> {
  if (file.size > MAX_FILE_BYTES) return refused(NOT_A_CARD)
  try {
    return readCard(await file.text(), today)
  } catch {
    return refused("Não deu para abrir o arquivo. Escolha de novo.")
  }
}

/**
 * What the card's own numbers add up to.
 *
 * @example cardSum({ opening_cents: 1000, lines: [{ kind: "payment", amount_cents: 300 }] }) // 700
 */
export function cardSum(card: {
  opening_cents: number
  lines: ReadonlyArray<Pick<OldDebtLineView, "kind" | "amount_cents">>
}): number {
  return (
    runningBalances(card.opening_cents, card.lines).at(-1) ?? card.opening_cents
  )
}

/**
 * The balance after each line, in order.
 *
 * @example runningBalances(1000, [{ kind: "purchase", amount_cents: 500 }, { kind: "payment", amount_cents: 300 }]) // [1500, 1200]
 */
export function runningBalances(
  openingCents: number,
  lines: ReadonlyArray<Pick<OldDebtLineView, "kind" | "amount_cents">>
): number[] {
  let balance = openingCents
  return lines.map((line) => {
    balance += line.kind === "purchase" ? line.amount_cents : -line.amount_cents
    return balance
  })
}

function sumRefusal(card: OldDebtCard): CardRefusal | null {
  const sum = cardSum(card)
  if (sum === card.balance_cents) return null
  return {
    reason: `A soma desta ficha não fecha: o saldo diz ${formatSignedBrl(card.balance_cents)}, mas as linhas somam ${formatSignedBrl(sum)}. Corrija o arquivo e escolha de novo.`,
    details: [],
  }
}

/** "Linha 3: pergunta", for a question about one line. */
export function questionWords(
  question: OldDebtCard["questions"][number]
): string {
  return question.line === null
    ? question.text
    : `Linha ${question.line}: ${question.text}`
}

/** Not confirmed yet, or still with a question that may change the amount or the person. */
function reviewRefusal(card: OldDebtCard): CardRefusal | null {
  const blocking = card.questions.filter((question) => question.blocks)
  if (card.status === "confirmed" && blocking.length === 0) return null
  const open = blocking.length > 0 ? blocking : card.questions
  return {
    reason:
      open.length > 0
        ? "Esta ficha ainda não foi confirmada. Falta responder no arquivo:"
        : "Esta ficha ainda não foi confirmada. Confira e confirme o arquivo antes de importar.",
    details: open.map(questionWords),
  }
}

function balanceRefusal(card: OldDebtCard): CardRefusal | null {
  if (card.balance_cents > 0) return null
  const reason =
    card.balance_cents === 0
      ? "Esta ficha está quitada: o saldo é zero, então não há dívida para registrar."
      : `O saldo desta ficha é negativo (${formatSignedBrl(card.balance_cents)}): quem deve é a loja. Não dá para registrar como dívida.`
  return { reason, details: [] }
}

function dateRefusal(card: OldDebtCard, today: string): CardRefusal | null {
  const reason = dateProblem(card, today)
  return reason === null ? null : { reason, details: [] }
}

function dateProblem(card: OldDebtCard, today: string): string | null {
  const { balance_date: balanceDay, due_on: dueOn } = card
  if (balanceDay > today)
    return `A data do saldo (${formatDay(balanceDay)}) ainda não chegou. Corrija o arquivo e escolha de novo.`
  const late = card.lines.findIndex(
    ({ date }) => date !== null && date > balanceDay
  )
  const lateDay = card.lines[late]?.date
  if (lateDay)
    return `A linha ${late + 1} é de ${formatDay(lateDay)}, depois da data do saldo (${formatDay(balanceDay)}). Corrija o arquivo e escolha de novo.`
  const latest = latestDueOn(today)
  if (dueOn !== null && dueOn > latest)
    return `O prazo (${formatDay(dueOn)}) passa do limite, ${formatDay(latest)}. Corrija o arquivo e escolha de novo.`
  return null
}

/**
 * The card's lines as the API keeps them: what was written on paper, the
 * reading's certainty and the questions stay in the file.
 *
 * @example cardLines(card)[0] // { kind: "purchase", amount_cents: 5000, happened_on: "2026-03-10", description: "Perfume" }
 */
export function cardLines(card: OldDebtCard): OldDebtLineView[] {
  return card.lines.map((line) => ({
    kind: line.kind,
    amount_cents: line.amount_cents,
    happened_on: line.date,
    description: line.description,
  }))
}

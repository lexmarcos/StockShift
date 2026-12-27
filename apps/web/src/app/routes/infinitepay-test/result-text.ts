import { COMPANY_TIME_ZONE } from "@/utils/expiry"

import { readTestOrderId, tryWords } from "./scenarios"
import type { Attempt, TestReturn } from "./test-memory"

// Temporary (see test-start.tsx): the words on the pages and in the text
// the tester sends.

const MOMENT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: COMPANY_TIME_ZONE,
  dateStyle: "short",
  timeStyle: "medium",
})

/** With seconds: they tie a try to its return. @example momentWords("2026-12-27T23:14:05Z") // "27/12/2026, 20:14:05" */
export function momentWords(iso: string): string {
  return MOMENT.format(new Date(iso))
}

export const SAID_WORDS = {
  approved: "Aprovado",
  declined: "Recusado",
  cancelled: "Cancelado",
  other: "Outra coisa",
} as const satisfies Record<NonNullable<Attempt["said"]>, string>

export type ReturnOutcome = { came: "yes" | "no" | "unknown"; words: string }

/**
 * Whether InfinitePay came back from `attempt`: known when this browser got
 * the return itself, marked by hand when another one did (an iPhone).
 *
 * @example returnOutcome(attempt, savedReturns()).words // "Nenhum retorno veio"
 */
export function returnOutcome(
  attempt: Attempt,
  returns: readonly TestReturn[]
): ReturnOutcome {
  const arrived = returns.find(
    ({ reading }) => reading.testOrderId === attempt.orderId
  )
  if (arrived)
    return {
      came: "yes",
      words: `Retorno recebido aqui em ${momentWords(arrived.at)}`,
    }
  if (attempt.page === "shown")
    return { came: "yes", words: "O retorno veio: a página abriu" }
  if (attempt.page === "blank")
    return {
      came: "yes",
      words: "O navegador abriu, mas a página não carregou",
    }
  if (attempt.page === "none")
    return { came: "no", words: "Nenhum retorno veio" }
  return { came: "unknown", words: "Falta marcar se o retorno veio" }
}

/** The whole return, short enough to send. */
export function returnText({ at, where, reading }: TestReturn): string {
  const fields = reading.fields.map(
    ({ name, says }, index) => `${index + 1}. ${name}: ${says}`
  )
  return [
    `Retorno do InfinitePay: ${reading.title}`,
    `${momentWords(at)} · ${where}`,
    ...(fields.length > 0
      ? fields
      : ["Nenhum campo veio (ou a página foi aberta à mão)"]),
    `Faltou: ${reading.missing.join(", ") || "nada"}`,
    `Aviso (warning): ${reading.warned ? "veio" : "não veio"}`,
  ].join("\n")
}

function attemptText(attempt: Attempt, returns: readonly TestReturn[]) {
  const { orderId, openedAt, backAt, said } = attempt
  return [
    `${tryWords(readTestOrderId(orderId))} (${orderId})`,
    `Saiu para o InfinitePay: ${momentWords(openedAt)}`,
    `Voltou a esta página: ${backAt ? momentWords(backAt) : "ainda não"}`,
    `InfinitePay mostrou: ${said ? SAID_WORDS[said] : "não marcado"}`,
    `Retorno: ${returnOutcome(attempt, returns).words}`,
  ].join("\n")
}

/** Every try, and the returns that arrived in this same browser. */
export function attemptsText(
  attempts: readonly Attempt[],
  returns: readonly TestReturn[],
  where: string
): string {
  return [
    `Testes do InfinitePay · ${where}`,
    ...attempts.map((attempt) => attemptText(attempt, returns)),
    ...returns.map(returnText),
  ].join("\n\n")
}

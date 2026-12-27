import { z } from "zod"

import { textProblem } from "@/testing/fake-inventory-rules"
import { dateFormProblem } from "@/testing/fake-sales-dates"
import { addMonths } from "@/testing/fake-sales-fiado-rules"

// An old debt's rules as FakeSalesApi applies them, with the API's check
// order and exact English details (apps/api/crates/sales/domain
// `old_debt.rs`). Written apart from the app's `old-debt-card.ts`.

export const oldDebtBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  opening_cents: z.number(),
  amount_cents: z.number(),
  as_of: z.string(),
  due_on: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  lines: z.array(
    z.strictObject({
      kind: z.string(),
      amount_cents: z.number(),
      happened_on: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
    })
  ),
})

export type FakeOldDebtBody = z.infer<typeof oldDebtBody>

const EARLIEST = "2000-01-01"

function outside(
  field: string,
  day: string,
  [latest, why]: [string, string]
): string | null {
  return day >= EARLIEST && day <= latest
    ? null
    : `${field} is ${day}; it must be between ${EARLIEST} and ${latest} (${why})`
}

function lineProblem(
  line: FakeOldDebtBody["lines"][number],
  index: number,
  asOf: string
): string | null {
  const at = `lines[${index}]`
  if (line.kind !== "purchase" && line.kind !== "payment")
    return `${at}.kind ${JSON.stringify(line.kind)} is unknown, expected purchase or payment`
  if (line.amount_cents <= 0)
    return `${at}.amount_cents must be > 0, got ${line.amount_cents}`
  const day = `${at}.happened_on`
  const text = line.description ?? ""
  return (
    dateFormProblem(day, line.happened_on) ??
    (line.happened_on == null
      ? null
      : outside(day, line.happened_on, [asOf, "as_of"])) ??
    (text.trim() === "" ? null : textProblem(`${at}.description`, text, 200))
  )
}

/** `OldDebt::parse`: the card itself, or the 422 detail. */
export function oldDebtProblem(body: FakeOldDebtBody): string | null {
  if (body.opening_cents < 0)
    return `opening_cents must be >= 0, got ${body.opening_cents}`
  if (body.amount_cents <= 0)
    return `amount_cents must be > 0, got ${body.amount_cents}`
  const dates =
    dateFormProblem("as_of", body.as_of) ??
    dateFormProblem("due_on", body.due_on)
  if (dates) return dates
  const note = body.note ?? ""
  const badNote = note.trim() === "" ? null : textProblem("note", note, 500)
  if (badNote) return badNote
  if (body.lines.length > 300)
    return `lines must have at most 300 entries, got ${body.lines.length}`
  for (const [index, line] of body.lines.entries()) {
    const wrong = lineProblem(line, index, body.as_of)
    if (wrong) return wrong
  }
  return sumProblem(body)
}

function sumProblem(body: FakeOldDebtBody): string | null {
  let bought = 0
  let paid = 0
  for (const line of body.lines)
    if (line.kind === "purchase") bought += line.amount_cents
    else paid += line.amount_cents
  const sum = body.opening_cents + bought - paid
  return sum === body.amount_cents
    ? null
    : `the balance is ${body.amount_cents} cents but the card adds up to ${sum} cents (${body.opening_cents} before the first line + ${bought} bought - ${paid} paid)`
}

/** `OldDebt::recorded_on`: its days against the day it is recorded. */
export function oldDebtDayProblem(
  body: FakeOldDebtBody,
  today: string
): string | null {
  return (
    outside("as_of", body.as_of, [today, "today"]) ??
    (body.due_on == null
      ? null
      : outside("due_on", body.due_on, [
          addMonths(today, 60),
          "5 years from today",
        ]))
  )
}

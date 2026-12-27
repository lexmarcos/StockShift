import type { Customer, OldDebtRequest } from "@/types/api"
import { foldText } from "@/utils/fold-text"
import { parseBrlToCents } from "@/utils/money"

import type { OldDebtInput } from "../api/record-old-debt"
import type { CardPerson } from "../api/suggest-customers"
import { cardLines, type OldDebtCard } from "./old-debt-card"

// An old debt before it is recorded: whose it is and what it says, from a
// card file or typed by hand.

/** Whose debt it is: someone registered, or the card's person, not yet. */
export type DebtOwner =
  | { kind: "registered"; customer: Customer }
  | { kind: "new"; person: CardPerson }

/** What an old debt says, whatever its store and idempotency key. */
export type OldDebtFacts = Omit<OldDebtRequest, "store_id" | "idempotency_key">

/**
 * A checked card as the API takes it. What the paper said word for word,
 * the reading's certainty and the questions stay in the browser.
 *
 * @example cardFacts(card).amount_cents // 15000
 */
export function cardFacts(card: OldDebtCard): OldDebtFacts {
  return {
    opening_cents: card.opening_cents,
    amount_cents: card.balance_cents,
    as_of: card.balance_date,
    due_on: card.due_on,
    note: null,
    lines: cardLines(card),
  }
}

/**
 * A debt typed by hand: only its balance is known, so it all counts as
 * owed before a first line that doesn't exist.
 *
 * @example typedFacts({ amount: "150,00", asOf: "2026-12-21", dueOn: "", note: "" }) // { opening_cents: 15000, amount_cents: 15000, as_of: "2026-12-21", due_on: null, note: null, lines: [] }
 */
export function typedFacts(input: OldDebtInput): OldDebtFacts {
  const parsed = parseBrlToCents(input.amount)
  if (!parsed.ok)
    throw new RangeError(`expected an amount in reais, got "${input.amount}"`)
  return {
    opening_cents: parsed.cents,
    amount_cents: parsed.cents,
    as_of: input.asOf,
    due_on: input.dueOn === "" ? null : input.dueOn,
    note: input.note.trim() || null,
    lines: [],
  }
}

/**
 * Whether two names (of stores, of people) are the same, ignoring case,
 * accents and spaces around.
 *
 * @example sameName("JANDUIS", "Janduís") // true
 */
export function sameName(one: string, other: string): boolean {
  return foldText(one.trim()) === foldText(other.trim())
}

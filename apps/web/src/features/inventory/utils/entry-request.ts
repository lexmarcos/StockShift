import type { CreateEntryRequest } from "@/types/api"
import { parseBrlToCents, type MoneyParse } from "@/utils/money"

import {
  MAX_ITEM_QUANTITY,
  type DraftItem,
  type EntryDraft,
} from "./entry-draft"

/** The API's `MAX_LOT_CODE_CHARS` (inventory domain, same as catalog names). */
export const MAX_LOT_CODE_LENGTH = 60

export type ItemProblems = Partial<
  Record<"cost" | "quantity" | "lotCode" | "expiresOn", string>
>

const COST_MESSAGES: Record<
  Exclude<MoneyParse, { ok: true }>["reason"],
  string
> = {
  empty: "Informe o custo de cada unidade (0,00 se foi brinde).",
  invalid: "Custo inválido. Use só números, como 24,90.",
  decimals: "Use no máximo 2 casas depois da vírgula, como 24,90.",
  "too-large": "Custo acima do limite de R$ 999.999,99.",
}

/**
 * What's wrong with one line, by field (empty = ready to send).
 *
 * @example itemProblems({ …item, cost: "" }) // { cost: "Informe o custo…" }
 */
export function itemProblems(item: DraftItem): ItemProblems {
  const problems: ItemProblems = {}
  const cost = parseBrlToCents(item.cost)
  if (!cost.ok) problems.cost = COST_MESSAGES[cost.reason]
  if (
    !Number.isInteger(item.quantity) ||
    item.quantity < 1 ||
    item.quantity > MAX_ITEM_QUANTITY
  )
    problems.quantity = `Quantidade de 1 a ${MAX_ITEM_QUANTITY}.`
  if (Array.from(item.lotCode.trim()).length > MAX_LOT_CODE_LENGTH)
    problems.lotCode = `Lote com no máximo ${MAX_LOT_CODE_LENGTH} caracteres.`
  if (item.expiresOn !== "" && !expiryInRange(item.expiresOn))
    problems.expiresOn = "Data de validade inválida."
  return problems
}

/** The API's `parse_expiry`: `YYYY-MM-DD`, 2000-01-01..2199-12-31. */
function expiryInRange(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "2000-01-01" &&
    value <= "2199-12-31"
  )
}

/** Whether every line is ready to send. */
export function draftIsReady(draft: EntryDraft): boolean {
  return (
    draft.storeId !== null &&
    draft.items.length > 0 &&
    draft.items.every((item) => Object.keys(itemProblems(item)).length === 0)
  )
}

/**
 * The `POST /stock/entries` body: blank lot and expiry go as null, costs in
 * cents, and the draft's own idempotency key.
 *
 * @example entryRequest(draft) // { store_id, idempotency_key: draft.idempotencyKey, items: [...] }
 */
export function entryRequest(draft: EntryDraft): CreateEntryRequest {
  if (draft.storeId === null)
    throw new Error("entryRequest needs a store; check draftIsReady first")
  return {
    store_id: draft.storeId,
    idempotency_key: draft.idempotencyKey,
    items: draft.items.map((item) => {
      const cost = parseBrlToCents(item.cost)
      if (!cost.ok)
        throw new Error(
          `line ${item.id} has cost "${item.cost}"; check draftIsReady first`
        )
      return {
        variant_id: item.variant.id,
        lot_code: item.lotCode.trim() || null,
        expires_on: item.expiresOn || null,
        quantity: item.quantity,
        unit_cost_cents: cost.cents,
      }
    }),
  }
}

// Prices and costs are integer cents end to end (the API's `*_cents`),
// shared by the catalog and inventory features. Typed text becomes cents by
// string surgery, never through a float, so "0,29" is 29 and not 28.999….

const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
})

const AMOUNT = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Highest price the form accepts: R$ 999.999,99 (safe in an i32 on the API). */
export const MAX_PRICE_CENTS = 99_999_999

function assertCents(cents: number): void {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`expected whole cents ≥ 0, got ${cents}`)
  }
}

/**
 * "R$ 39,90" (Intl's no-break space after "R$", so it never wraps apart).
 *
 * @example formatBrl(3990) // "R$ 39,90"
 */
export function formatBrl(cents: number): string {
  assertCents(cents)
  return BRL.format(cents / 100)
}

/**
 * An amount that may be below zero (money given back, a loss): Intl's
 * "-R$ 4,70". Prices and what someone pays keep `formatBrl`, which refuses
 * a negative.
 *
 * @example formatSignedBrl(-470) // "-R$ 4,70"
 */
export function formatSignedBrl(cents: number): string {
  if (!Number.isSafeInteger(cents))
    throw new RangeError(`expected whole cents, got ${cents}`)
  return BRL.format(cents / 100)
}

/**
 * The amount alone, as the price field shows it: "1.234,50".
 *
 * @example formatAmount(123450) // "1.234,50"
 */
export function formatAmount(cents: number): string {
  assertCents(cents)
  return AMOUNT.format(cents / 100)
}

/**
 * One price, or "R$ 29,90 a R$ 49,90" for a product whose variants differ.
 * A no-break space keeps "a" with the first price, so a narrow column
 * breaks the range in one place only: "R$ 29,90 a" / "R$ 49,90".
 *
 * @example formatPriceRange(2990, 4990) // "R$ 29,90 a R$ 49,90"
 */
export function formatPriceRange(minCents: number, maxCents: number): string {
  if (minCents === maxCents) return formatBrl(minCents)
  return `${formatBrl(minCents)} a ${formatBrl(maxCents)}`
}

export type MoneyParse =
  | { ok: true; cents: number }
  | { ok: false; reason: "empty" | "invalid" | "decimals" | "too-large" }

/**
 * Splits "1.234,56" into whole and fraction digits. pt-BR first: a comma is
 * the decimal mark; with both marks, the last one is. A lone dot followed by
 * exactly three digits is a thousands mark ("1.234" = mil duzentos e
 * trinta e quatro); with one or two digits it's decimal ("39.9", from a
 * keyboard without a comma).
 */
function splitAmount(text: string): { whole: string; fraction: string } {
  const lastComma = text.lastIndexOf(",")
  const lastDot = text.lastIndexOf(".")
  let decimalAt = Math.max(lastComma, lastDot)
  const onlyDots = lastComma === -1 && lastDot !== -1
  const dotCount = text.split(".").length - 1
  if (onlyDots && (dotCount > 1 || text.length - lastDot - 1 === 3)) {
    decimalAt = -1
  }
  if (decimalAt === -1) return { whole: text, fraction: "" }
  return {
    whole: text.slice(0, decimalAt),
    fraction: text.slice(decimalAt + 1),
  }
}

/**
 * Typed price → cents. Accepts "39,90", "39.90", "39", "1.234,56" and a
 * leading "R$".
 *
 * @example parseBrlToCents("39,90") // { ok: true, cents: 3990 }
 */
export function parseBrlToCents(input: string): MoneyParse {
  const text = input.replace(/^\s*R\$\s*/, "").replace(/\s/g, "")
  if (text === "") return { ok: false, reason: "empty" }
  if (!/^[\d.,]+$/.test(text)) return { ok: false, reason: "invalid" }
  const { whole, fraction } = splitAmount(text)
  if (/[,]/.test(whole) || !/^\d*$/.test(fraction)) {
    return { ok: false, reason: "invalid" }
  }
  const wholeDigits = whole.replace(/\./g, "")
  if (!/^\d*$/.test(wholeDigits) || (wholeDigits + fraction).length === 0) {
    return { ok: false, reason: "invalid" }
  }
  if (fraction.length > 2) return { ok: false, reason: "decimals" }
  if (wholeDigits.replace(/^0+/, "").length > 7) {
    return { ok: false, reason: "too-large" }
  }
  const cents =
    Number(wholeDigits || "0") * 100 + Number(fraction.padEnd(2, "0"))
  if (cents > MAX_PRICE_CENTS) return { ok: false, reason: "too-large" }
  return { ok: true, cents }
}

const MONEY_MESSAGES: Record<
  Exclude<MoneyParse, { ok: true }>["reason"],
  string
> = {
  empty: "Informe o preço de venda.",
  invalid: "Preço inválido. Use só números, como 39,90.",
  decimals: "Use no máximo 2 casas depois da vírgula, como 39,90.",
  "too-large": "Preço acima do limite de R$ 999.999,99.",
}

/**
 * The pt-BR message for a price that didn't parse.
 *
 * @example moneyErrorMessage("decimals") // "Use no máximo 2 casas depois da vírgula, como 39,90."
 */
export function moneyErrorMessage(
  reason: Exclude<MoneyParse, { ok: true }>["reason"]
): string {
  return MONEY_MESSAGES[reason]
}

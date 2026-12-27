// The inventory API's input rules as FakeInventoryApi applies them, with
// its exact English details and check order (apps/api/crates/inventory/
// domain: code.rs, documents.rs, lib.rs; catalog text.rs for names and
// notes). Written apart from the app's code, like the catalog fake's GTIN
// check, so a bug in `components/labels/unit-code.ts` can't hide behind
// the same bug here.

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
const QR_PREFIX = "SS1:"
/** The API quotes at most this many characters of what was sent. */
const QUOTED_CHARS = 20

/**
 * The API's `parse_id_list` (`variant_ids`, `product_ids`): comma-separated
 * UUIDs, 1..`max`; the 422 detail otherwise (a missing parameter is the
 * query extractor's 422). The fake's own ids aren't UUIDs, so any id
 * without spaces or commas counts.
 */
export function parseIdList(
  field: string,
  raw: string | null,
  max: number
): string[] | string {
  if (raw === null)
    return `query: Failed to deserialize query string: missing field \`${field}\``
  const parts = raw.split(",")
  const bad = parts.find((part) => /^\s*$|\S\s+\S/.test(part))
  if (bad !== undefined)
    return `${field}: ${JSON.stringify(bad)} is not a UUID; expected comma-separated UUIDs`
  if (parts.length > max)
    return `${field}: at most ${max} ids, got ${parts.length}`
  return parts.map((part) => part.trim())
}

/** Σ i · index(cᵢ), i from 1. A valid code's sum is a multiple of 31. */
function weightedSum(characters: string): number {
  let sum = 0
  for (let index = 0; index < characters.length; index += 1)
    sum += (index + 1) * ALPHABET.indexOf(characters.charAt(index))
  return sum
}

/** The 7th character that makes the sum a multiple of 31 (by trying them all). */
function checkCharacter(six: string): string {
  const base = weightedSum(six)
  for (const candidate of ALPHABET) {
    if ((base + 7 * ALPHABET.indexOf(candidate)) % 31 === 0) return candidate
  }
  throw new Error(`no check character for ${JSON.stringify(six)}`)
}

/**
 * A unit code with a valid check character from six random alphabet picks.
 *
 * @example fakeUnitCode(seededRandom(1)) // e.g. "7K3QX9M"
 */
export function fakeUnitCode(random: () => number): string {
  let six = ""
  for (let index = 0; index < 6; index += 1)
    six += ALPHABET.charAt(Math.floor(random() * 31))
  return six + checkCharacter(six)
}

/** `code` with its check character replaced by a wrong one. */
export function withWrongCheck(code: string): string {
  const right = code.charAt(6)
  const wrong = ALPHABET.charAt((ALPHABET.indexOf(right) + 1) % 31)
  return code.slice(0, 6) + wrong
}

function quoted(raw: string): string {
  return JSON.stringify(Array.from(raw).slice(0, QUOTED_CHARS).join(""))
}

/**
 * The API's `UnitCode::parse`: trimmed, any case, `SS1:` optional, then 7
 * alphabet characters whose weighted sum is a multiple of 31; else 422.
 */
export function parseUnitCode(
  raw: string
): { ok: true; code: string } | { ok: false; detail: string } {
  const upper = raw.trim().toUpperCase()
  const code = upper.startsWith(QR_PREFIX)
    ? upper.slice(QR_PREFIX.length)
    : upper
  if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$/.test(code))
    return {
      ok: false,
      detail: `unit code ${quoted(raw)} is malformed: expected 7 characters from ${ALPHABET}, optionally prefixed by ${QR_PREFIX}`,
    }
  if (weightedSum(code) % 31 !== 0)
    return {
      ok: false,
      detail: `unit code ${quoted(raw)} has a wrong check character: a character was mistyped or swapped`,
    }
  return { ok: true, code }
}

/**
 * Catalog `FreeText`/`CatalogName` rules: trimmed, not blank, at most
 * `max` characters. Null when fine.
 *
 * @example textProblem("name", " ", 60) // 'name " " is invalid: must not be blank'
 */
export function textProblem(
  field: string,
  raw: string,
  max: 60 | 120 | 200 | 500
): string | null {
  const value = raw.trim()
  const invalid = (reason: string) =>
    `${field} ${JSON.stringify(raw)} is invalid: ${reason}`
  if (value === "") return invalid("must not be blank")
  if (Array.from(value).length > max)
    return invalid(`longer than ${max} characters`)
  return null
}

export const WRITE_OFF_REASONS = [
  "damaged",
  "expired",
  "gift",
  "own_use",
  "lost",
  "other",
] as const

/** The API's `parse_expiry`: a real date, 2000-01-01..2199-12-31. */
export function expiryProblem(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  const date = match ? new Date(`${raw}T00:00:00Z`) : null
  const real =
    date !== null &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === raw &&
    raw >= "2000-01-01" &&
    raw <= "2199-12-31"
  if (real) return null
  return `expires_on ${JSON.stringify(raw)} is not a date in YYYY-MM-DD form between 2000-01-01 and 2199-12-31`
}

/** Accent- and case-insensitive text for search, like the catalog's `catalog_fold`. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

/**
 * The API's `parse_unit_codes`: 1..200 codes, each valid, none repeated
 * (after normalizing). The normalized codes, or the 422 detail.
 *
 * @example parseUnitCodes(["ss1:7k3qx9m"]) // ["7K3QX9M"]
 */
export function parseUnitCodes(raw: readonly string[]): string[] | string {
  if (raw.length < 1 || raw.length > 200)
    return `unit_codes must have between 1 and 200 codes, got ${raw.length}`
  const codes: string[] = []
  for (const text of raw) {
    const parsed = parseUnitCode(text)
    if (!parsed.ok) return parsed.detail
    if (codes.includes(parsed.code))
      return `unit code ${parsed.code} is listed more than once`
    codes.push(parsed.code)
  }
  return codes
}

/**
 * A document note: blank = none, at most 500 characters.
 *
 * @example noteOf("  ") // null
 */
export function noteOf(
  raw: string | null | undefined
): string | null | { problem: string } {
  if (raw == null || raw.trim() === "") return null
  const invalid = textProblem("note", raw, 500)
  return invalid ? { problem: invalid } : raw.trim()
}

/** `YYYY-MM-DD` plus `days`, on the calendar. */
export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number)
  const date = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days)
  )
  return date.toISOString().slice(0, 10)
}

/**
 * The API's `CostSight`: a cost (or a profit) leaves the server only for
 * callers holding `costs.view`; everyone else gets `null`.
 *
 * @example shownCost({ permissions: ["sales.create"] }, 3500) // null
 */
export function shownCost(
  me: { permissions: readonly string[] },
  cents: number
): number | null {
  return me.permissions.includes("costs.view") ? cents : null
}

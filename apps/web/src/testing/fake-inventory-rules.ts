// The inventory contract's rules as FakeInventoryApi applies them, written
// apart from the app's code (like the catalog fake's GTIN check), so a bug
// in `features/inventory/utils/unit-code.ts` can't hide behind the same bug
// here. RECONCILE AT MERGE with apps/api's inventory domain: the check
// character's weights (assumed 1..6) and the English details below.

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

/** Contract: "mod-31 weighted sum"; the n-th character (from 1) weighs n here. */
function checkCharacter(six: string): string {
  let sum = 0
  for (let index = 0; index < 6; index += 1) {
    sum += (index + 1) * ALPHABET.indexOf(six.charAt(index))
  }
  return ALPHABET.charAt(sum % 31)
}

/**
 * A unit code with a valid check character from six random alphabet picks.
 *
 * @example fakeUnitCode(seededRandom(1)) // "7K3QX9…"
 */
export function fakeUnitCode(random: () => number): string {
  let six = ""
  for (let index = 0; index < 6; index += 1)
    six += ALPHABET.charAt(Math.floor(random() * 31))
  return six + checkCharacter(six)
}

/** `fakeUnitCode` with the check character replaced by a wrong one. */
export function withWrongCheck(code: string): string {
  const right = code.charAt(6)
  const wrong = ALPHABET.charAt((ALPHABET.indexOf(right) + 1) % 31)
  return code.slice(0, 6) + wrong
}

/**
 * The API's reading of `GET /stock/units/{code}`: `SS1:` optional, then 7
 * alphabet characters whose last one checks the rest; otherwise 422.
 */
export function parseUnitCode(
  raw: string
): { ok: true; code: string } | { ok: false; detail: string } {
  const code = raw.startsWith("SS1:") ? raw.slice(4) : raw
  if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$/.test(code))
    return { ok: false, detail: `unit code "${raw}" is malformed` }
  if (checkCharacter(code.slice(0, 6)) !== code.charAt(6))
    return {
      ok: false,
      detail: `unit code "${raw}" has a wrong check character`,
    }
  return { ok: true, code }
}

/** Store names: trimmed, 1..60 characters (like catalog names). */
export function storeNameProblem(name: string): string | null {
  const count = Array.from(name.trim()).length
  if (count === 0) return "name must not be empty"
  if (count > 60) return `name has ${count} characters, expected 1 to 60`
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

/** Accent- and case-insensitive text for search, like the catalog's `catalog_fold`. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

/** `YYYY-MM-DD` plus `days`, on the calendar. */
export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number)
  const date = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days)
  )
  return date.toISOString().slice(0, 10)
}

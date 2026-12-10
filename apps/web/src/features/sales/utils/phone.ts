// Customers' phones, as the API reads them (`sales_domain::Phone`): a
// Brazilian number, area code (2 digits, no 0) + 8-digit landline starting
// 2..5 or 9-digit mobile starting 9; spaces, `()-.+` allowed; a leading
// 55 (12–13 digits) or trunk 0 (11–12 digits) dropped. The API stores and
// returns digits only (`84998765432`).

const ALLOWED = /^[\d\s().+-]*$/
const NATIONAL = /^[1-9]{2}(9\d{8}|[2-5]\d{7})$/

function withoutPrefixes(digits: string): string {
  const national =
    digits.startsWith("55") && (digits.length === 12 || digits.length === 13)
      ? digits.slice(2)
      : digits
  return national.startsWith("0") &&
    (national.length === 11 || national.length === 12)
    ? national.slice(1)
    : national
}

/**
 * The phone's digits as the API will store them, `null` when blank, or
 * `undefined` when the API would refuse it.
 *
 * @example phoneDigits("+55 (84) 99876-5432") // "84998765432"
 * @example phoneDigits("  ") // null
 * @example phoneDigits("9876-5432") // undefined (no area code)
 */
export function phoneDigits(raw: string): string | null | undefined {
  if (raw.trim() === "") return null
  if (!ALLOWED.test(raw)) return undefined
  const national = withoutPrefixes(raw.replaceAll(/\D/g, ""))
  return NATIONAL.test(national) ? national : undefined
}

/**
 * Digits as people write them: "(84) 99876-5432", "(84) 3321-1234".
 * Anything else is shown as it came.
 *
 * @example formatPhone("84998765432") // "(84) 99876-5432"
 */
export function formatPhone(digits: string): string {
  const match = /^(\d{2})(\d{4,5})(\d{4})$/.exec(digits)
  if (!match) return digits
  return `(${match[1]}) ${match[2]}-${match[3]}`
}

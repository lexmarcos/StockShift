// GTIN check digits (GS1 General Specifications §7.9): the barcodes on
// manufacturer packaging — EAN-13, EAN-8, UPC-A (GTIN-12) and GTIN-14 on
// cartons (ITF-14). A camera can misread a bar and a person can mistype a
// digit; the check digit catches both. The one implementation in the app:
// the scanner, manual entry and the catalog's barcode fields all use it,
// and it matches the API's `Gtin` (apps/api/crates/catalog/domain/src/gtin.rs).

export const GTIN_LENGTHS: readonly number[] = [8, 12, 13, 14]

/**
 * The check digit GS1 appends to `body` (the GTIN without its last digit):
 * weights 3, 1, 3… from the rightmost body digit.
 *
 * @example gtinCheckDigit("789123456789") // 5
 */
export function gtinCheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) {
    throw new Error(`gtinCheckDigit expects digits only, got "${body}"`)
  }
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i])
    sum += i % 2 === 0 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10
}

export type GtinProblem = "not-digits" | "length" | "check-digit"

/**
 * Why `code` isn't a GTIN, or null when it is: ASCII digits only, 8, 12,
 * 13 or 14 long, last digit = check digit.
 *
 * @example gtinProblem("7891234567894") // "check-digit"
 */
export function gtinProblem(code: string): GtinProblem | null {
  if (!/^\d+$/.test(code)) return "not-digits"
  if (!GTIN_LENGTHS.includes(code.length)) return "length"
  const body = code.slice(0, -1)
  return gtinCheckDigit(body) === Number(code.slice(-1)) ? null : "check-digit"
}

/**
 * Whether `code` is an 8, 12, 13 or 14-digit GTIN whose last digit matches.
 *
 * @example isValidGtin("7891234567895") // true
 * @example isValidGtin("7891234567894") // false (check digit should be 5)
 */
export function isValidGtin(code: string): boolean {
  return gtinProblem(code) === null
}

/**
 * What people type or paste: spaces and dashes go, the rest is kept as is.
 *
 * @example normalizeBarcode(" 7891000-315507 ") // "7891000315507"
 */
export function normalizeBarcode(input: string): string {
  return input.replace(/[\s-]/g, "")
}

/**
 * The GTIN-14 form of `code` (zeros on the left): the barcode's identity.
 * A 12-digit UPC-A and its 13-digit EAN spelling (a leading 0) are the same
 * barcode, as they are for the API.
 *
 * @example gtin14("036000291452") // "00036000291452"
 * @example gtin14("0036000291452") === gtin14("036000291452") // true
 */
export function gtin14(code: string): string {
  return code.padStart(14, "0")
}

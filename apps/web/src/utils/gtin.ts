// GTIN check digits (GS1 General Specifications §7.9): the barcodes on
// manufacturer packaging — EAN-13, EAN-8, UPC-A (GTIN-12) and GTIN-14 on
// cartons (ITF-14). A camera can misread a bar; the check digit catches it.

const GTIN_PATTERN = /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/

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

/**
 * Whether `code` is an 8, 12, 13 or 14-digit GTIN whose last digit matches.
 *
 * @example isValidGtin("7891234567895") // true
 * @example isValidGtin("7891234567894") // false (check digit should be 5)
 */
export function isValidGtin(code: string): boolean {
  if (!GTIN_PATTERN.test(code)) return false
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.slice(-1))
}

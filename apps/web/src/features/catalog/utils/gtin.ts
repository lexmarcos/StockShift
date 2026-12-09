// Manufacturer barcodes (EAN-8, UPC-A, EAN-13, GTIN-14) as the API accepts
// them: digits only, 8/12/13/14 long, valid GS1 check digit. Checking here
// catches a mistyped digit next to the field instead of after saving.

export const GTIN_LENGTHS: readonly number[] = [8, 12, 13, 14]

/**
 * The GS1 check digit for `body` (every digit but the last): weights 3 and
 * 1 alternate from the right, and the check digit tops the sum up to a
 * multiple of 10.
 *
 * @example gtinCheckDigit("789100031550") // 7 (EAN-13 7891000315507)
 */
export function gtinCheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) {
    throw new RangeError(`expected digits only, got "${body}"`)
  }
  let sum = 0
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body[body.length - 1 - i])
    sum += i % 2 === 0 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10
}

/**
 * What people type or paste: spaces and dashes go, the rest is kept as is.
 *
 * @example normalizeBarcode(" 7891000-315507 ") // "7891000315507"
 */
export function normalizeBarcode(input: string): string {
  return input.replace(/[\s-]/g, "")
}

export type GtinProblem = "not-digits" | "length" | "check-digit"

/**
 * Why `code` isn't a valid GTIN, or null when it is.
 *
 * @example gtinProblem("7891000315508") // "check-digit"
 */
export function gtinProblem(code: string): GtinProblem | null {
  if (!/^\d+$/.test(code)) return "not-digits"
  if (!GTIN_LENGTHS.includes(code.length)) return "length"
  const body = code.slice(0, -1)
  if (gtinCheckDigit(body) !== Number(code.slice(-1))) return "check-digit"
  return null
}

const GTIN_MESSAGES: Record<GtinProblem, string> = {
  "not-digits": "Use só números no código de barras.",
  length:
    "O código de barras tem 8, 12, 13 ou 14 números. Confira se faltou algum.",
  "check-digit":
    "Este código de barras não confere. Confira os números na embalagem.",
}

/**
 * The pt-BR message for an invalid barcode.
 *
 * @example gtinErrorMessage("length")
 */
export function gtinErrorMessage(problem: GtinProblem): string {
  return GTIN_MESSAGES[problem]
}

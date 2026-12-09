// Unit codes, the short code printed on each item's QR label (contract:
// "Unit"): 6 random characters + 1 check character from an alphabet with no
// look-alikes (no 0/O/1/I/L). The QR carries `SS1:` + code so a scan can tell
// our labels from anyone else's; typed by hand, the bare code is enough.

/** 31 characters, so the check is a sum mod a prime. */
export const UNIT_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

/** What a QR on one of our labels starts with. */
export const LABEL_PREFIX = "SS1:"

export const UNIT_CODE_LENGTH = 7

/**
 * RECONCILE AT MERGE: the contract says "mod-31 weighted sum" without the
 * weights. Assumed: the n-th character (from 1) weighs n. Distinct weights
 * 1..6 under a prime modulus catch every single wrong character and every
 * swap of neighbours. If the API weighs differently, this constant (and the
 * fake's own copy in `testing/fake-inventory-rules.ts`) must follow it, or
 * every real label reads as mistyped.
 */
export const UNIT_CODE_WEIGHTS: readonly number[] = [1, 2, 3, 4, 5, 6]

/**
 * The check character for the six characters of `body`.
 *
 * @example unitCheckChar("7K3QX9") // one character of UNIT_CODE_ALPHABET
 */
export function unitCheckChar(body: string): string {
  if (body.length !== UNIT_CODE_WEIGHTS.length)
    throw new RangeError(
      `expected ${UNIT_CODE_WEIGHTS.length} characters, got "${body}"`
    )
  let sum = 0
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index)
    const value = UNIT_CODE_ALPHABET.indexOf(char)
    if (value === -1)
      throw new RangeError(`"${char}" isn't in the unit code alphabet`)
    sum += value * (UNIT_CODE_WEIGHTS[index] ?? 0)
  }
  return UNIT_CODE_ALPHABET.charAt(sum % UNIT_CODE_ALPHABET.length)
}

const CODE_SHAPE = new RegExp(`^[${UNIT_CODE_ALPHABET}]{${UNIT_CODE_LENGTH}}$`)

/** Whether `code` (already upper case) has the shape and the right check character. */
export function isValidUnitCode(code: string): boolean {
  if (!CODE_SHAPE.test(code)) return false
  return unitCheckChar(code.slice(0, -1)) === code.slice(-1)
}

/**
 * What a scanned or typed label is:
 * - `unit`: one of ours, with a code that checks out;
 * - `mistyped`: one of ours (or shaped like our code), but the check
 *   character disagrees — a typo or a damaged print, ask to retype;
 * - `foreign`: some other QR code (a product's site, a payment…).
 */
export type LabelRead =
  | { kind: "unit"; code: string }
  | { kind: "mistyped"; code: string }
  | { kind: "foreign" }

/**
 * Reads a label: trims, ignores case and spaces, strips `SS1:`.
 *
 * @example readUnitLabel("SS1:7K3QX9A") // { kind: "unit", code: "7K3QX9A" } when the check matches
 * @example readUnitLabel("https://natura.com.br") // { kind: "foreign" }
 */
export function readUnitLabel(raw: string): LabelRead {
  const text = raw.replaceAll(/\s/g, "").toUpperCase()
  const prefixed = text.startsWith(LABEL_PREFIX)
  const code = prefixed ? text.slice(LABEL_PREFIX.length) : text
  if (!CODE_SHAPE.test(code))
    return prefixed ? { kind: "mistyped", code } : { kind: "foreign" }
  return isValidUnitCode(code)
    ? { kind: "unit", code }
    : { kind: "mistyped", code }
}

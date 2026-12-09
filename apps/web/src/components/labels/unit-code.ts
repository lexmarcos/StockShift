// The unit code printed on each label (inventory contract, "Unit"): 7
// characters from an alphabet without look-alikes (no 0/O/1/I/L), the last
// a check character. Same rule as the API (apps/api/crates/inventory/domain/
// src/code.rs): the sum of i · index(cᵢ) for i = 1..7 is a multiple of 31,
// so one mistyped character is caught. A label never prints a code the API
// would refuse.

export const UNIT_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
export const UNIT_CODE_LENGTH = 7
/** Tells our labels apart from other QR codes the camera may see. */
export const UNIT_QR_PREFIX = "SS1:"

const UNIT_CODE_SHAPE = new RegExp(
  `^[${UNIT_CODE_ALPHABET}]{${UNIT_CODE_LENGTH}}$`
)
const MODULUS = UNIT_CODE_ALPHABET.length
// 7 · 9 = 63 ≡ 1 (mod 31): multiplying by 9 divides by the last weight.
const INVERSE_OF_LAST_WEIGHT = 9

function weightedSum(characters: string): number {
  return Array.from(characters).reduce(
    (sum, character, index) =>
      sum + (index + 1) * UNIT_CODE_ALPHABET.indexOf(character),
    0
  )
}

/**
 * Seven alphabet characters whose check character matches.
 *
 * @example isUnitCode("7K3QX9M") // true
 * @example isUnitCode("7K3QX9A") // false: wrong check character
 */
export function isUnitCode(code: string): boolean {
  return UNIT_CODE_SHAPE.test(code) && weightedSum(code) % MODULUS === 0
}

/**
 * The 6 random characters plus their check character (test fixtures and
 * made-up demo codes; real codes come from the API).
 *
 * @example withCheckCharacter("7K3QX9") // "7K3QX9M"
 */
export function withCheckCharacter(body: string): string {
  if (!new RegExp(`^[${UNIT_CODE_ALPHABET}]{6}$`).test(body)) {
    throw new Error(
      `unit code body ${JSON.stringify(body)} is not 6 characters of ${UNIT_CODE_ALPHABET}`
    )
  }
  const missing = (MODULUS - (weightedSum(body) % MODULUS)) % MODULUS
  return (
    body +
    UNIT_CODE_ALPHABET.charAt((missing * INVERSE_OF_LAST_WEIGHT) % MODULUS)
  )
}

/**
 * What the label's QR carries.
 *
 * @example unitQrPayload("7K3QX9M") // "SS1:7K3QX9M"
 */
export function unitQrPayload(code: string): string {
  if (!isUnitCode(code)) {
    throw new Error(
      `unit code ${JSON.stringify(code)} is not ${UNIT_CODE_LENGTH} characters of ${UNIT_CODE_ALPHABET} with a valid check character`
    )
  }
  return UNIT_QR_PREFIX + code
}

/**
 * The code in two groups (3 + 4), easier to read aloud and to type.
 *
 * @example groupUnitCode("7K3QX9M") // ["7K3", "QX9M"]
 */
export function groupUnitCode(code: string): [string, string] {
  return [code.slice(0, 3), code.slice(3)]
}

// The unit code printed on each label (inventory contract, "Unit"): 7
// characters from an alphabet without look-alikes (no 0/O/1/I/L). The check
// character's weights belong to the API; here only the shape is checked,
// so a label never prints something that can't be a code.

export const UNIT_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
export const UNIT_CODE_LENGTH = 7
/** Tells our labels apart from other QR codes the camera may see. */
export const UNIT_QR_PREFIX = "SS1:"

const UNIT_CODE_SHAPE = new RegExp(
  `^[${UNIT_CODE_ALPHABET}]{${UNIT_CODE_LENGTH}}$`
)

/** @example isUnitCodeShape("7K3QX9A") // true */
export function isUnitCodeShape(code: string): boolean {
  return UNIT_CODE_SHAPE.test(code)
}

/**
 * What the label's QR carries.
 *
 * @example unitQrPayload("7K3QX9A") // "SS1:7K3QX9A"
 */
export function unitQrPayload(code: string): string {
  if (!isUnitCodeShape(code)) {
    throw new Error(
      `unit code ${JSON.stringify(code)} is not ${UNIT_CODE_LENGTH} characters of ${UNIT_CODE_ALPHABET}`
    )
  }
  return UNIT_QR_PREFIX + code
}

/**
 * The code in two groups (3 + 4), easier to read aloud and to type.
 *
 * @example groupUnitCode("7K3QX9A") // ["7K3", "QX9A"]
 */
export function groupUnitCode(code: string): [string, string] {
  return [code.slice(0, 3), code.slice(3)]
}

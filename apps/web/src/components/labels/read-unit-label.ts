import {
  isUnitCode,
  UNIT_CODE_ALPHABET,
  UNIT_CODE_LENGTH,
  UNIT_QR_PREFIX,
} from "@/components/labels/unit-code"

// What a scanned or typed label is. The check character itself lives in
// `components/labels/unit-code.ts` (the app's only implementation, the
// API's rule); this only tells our labels from other codes, like the API's
// `UnitCode::parse`: trimmed, any case, `SS1:` optional.

const CODE_SHAPE = new RegExp(`^[${UNIT_CODE_ALPHABET}]{${UNIT_CODE_LENGTH}}$`)

/**
 * - `unit`: one of ours, with a code that checks out;
 * - `mistyped`: ours (or shaped like our code), but the check character
 *   disagrees — a typo or a damaged print, ask to read it again;
 * - `foreign`: some other QR code (a product's site, a payment…).
 */
export type LabelRead =
  | { kind: "unit"; code: string }
  | { kind: "mistyped"; code: string }
  | { kind: "foreign" }

/**
 * @example readUnitLabel("SS1:7K3QX9M") // { kind: "unit", code: "7K3QX9M" }
 * @example readUnitLabel(" 7k3 qx9a ") // { kind: "mistyped", code: "7K3QX9A" }
 * @example readUnitLabel("https://natura.com.br") // { kind: "foreign" }
 */
export function readUnitLabel(raw: string): LabelRead {
  const text = raw.replaceAll(/\s/g, "").toUpperCase()
  const prefixed = text.startsWith(UNIT_QR_PREFIX)
  const code = prefixed ? text.slice(UNIT_QR_PREFIX.length) : text
  if (!CODE_SHAPE.test(code))
    return prefixed ? { kind: "mistyped", code } : { kind: "foreign" }
  return isUnitCode(code) ? { kind: "unit", code } : { kind: "mistyped", code }
}

/**
 * What a list that collects labels (write-off, transfer, receipt, count)
 * says about a read it won't send; null for one of our codes.
 *
 * @example labelReadNotice({ kind: "foreign" }) // "Esta etiqueta não é do StockShift."
 */
export function labelReadNotice(
  read: Exclude<LabelRead, { kind: "unit" }>
): string
export function labelReadNotice(read: LabelRead): string | null
export function labelReadNotice(read: LabelRead): string | null {
  if (read.kind === "foreign") return "Esta etiqueta não é do StockShift."
  if (read.kind === "mistyped")
    return `Código de etiqueta inválido: ${read.code}. Leia de novo.`
  return null
}

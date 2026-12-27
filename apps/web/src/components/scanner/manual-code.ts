import { readUnitLabel } from "@/components/labels/read-unit-label"
import {
  formatsToRead,
  normalizeDetection,
  type ScanFormat,
  type ScanResult,
} from "@/lib/barcode-decoder"

const GTIN_FORMAT_BY_LENGTH: Record<number, ScanFormat> = {
  8: "ean_8",
  12: "upc_a",
  13: "ean_13",
  14: "itf",
}

const LABEL_SHAPE = "7 letras e números, como 7K3 QX9M"

export type ManualCode = ScanResult | { error: string }

/**
 * What to type, for the codes a screen takes.
 *
 * @example manualHint(["qr_code"]) // "O código impresso na etiqueta: 7 letras e números, como 7K3 QX9M."
 */
export function manualHint(accepted: readonly ScanFormat[]): string {
  if (!accepted.includes("qr_code")) return "Os números embaixo das barras."
  if (accepted.length === 1)
    return `O código impresso na etiqueta: ${LABEL_SHAPE}.`
  return `Os números embaixo das barras ou o código da etiqueta (${LABEL_SHAPE}).`
}

/**
 * Where only our labels are taken: a barcode or half a code is said here,
 * and stays typed to be fixed. One with a wrong letter goes on: the screen
 * names it, as when the camera reads a damaged label.
 */
function readTypedLabel(value: string): ManualCode {
  if (/^\d+$/.test(value) && value.length in GTIN_FORMAT_BY_LENGTH)
    return {
      error: `Este é o código de barras do produto. Digite o da etiqueta: ${LABEL_SHAPE}.`,
    }
  if (readUnitLabel(value).kind === "foreign")
    return { error: `O código da etiqueta tem ${LABEL_SHAPE}.` }
  return { format: "qr_code", value }
}

/**
 * A typed code as if it had been scanned. Only digits with a GTIN's length
 * are a product barcode, and then the check digit must match (a typo in the
 * 13 digits is caught here, like a misread bar); anything else is a platform
 * label, which QR codes carry (and checked here where nothing else is
 * taken).
 *
 * @example readManualCode(" 7891234567895 ", ["ean_13"]) // { format: "ean_13", value: "7891234567895" }
 * @example readManualCode("7891234567894", ["ean_13"]) // { error: "Código de barras inválido…" }
 */
export function readManualCode(
  typed: string,
  accepted: readonly ScanFormat[]
): ManualCode {
  const value = typed.replaceAll(/\s/g, "")
  if (value === "") return { error: "Digite o código." }
  if (accepted.every((format) => format === "qr_code"))
    return readTypedLabel(value)
  const gtinFormat = /^\d+$/.test(value)
    ? GTIN_FORMAT_BY_LENGTH[value.length]
    : undefined
  // Same rules as a scan: check digit, UPC-A typed with a leading 0 → upc_a.
  const read = normalizeDetection({
    format: gtinFormat ?? "qr_code",
    rawValue: value,
  })
  if (!read) {
    return {
      error:
        "Código de barras inválido: algum número está errado. Confira os números embaixo das barras.",
    }
  }
  if (!formatsToRead(accepted).includes(read.format)) {
    return { error: "Este tipo de código não serve aqui." }
  }
  return read
}

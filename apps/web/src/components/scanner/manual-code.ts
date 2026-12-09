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

export type ManualCode = ScanResult | { error: string }

/**
 * A typed code as if it had been scanned. Only digits with a GTIN's length
 * are a product barcode, and then the check digit must match (a typo in the
 * 13 digits is caught here, like a misread bar); anything else is a platform
 * label, which QR codes carry.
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

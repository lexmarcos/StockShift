import type { ScanFormat } from "@/lib/barcode-decoder"

/** What each code is called in the user's world. */
export const SCAN_FORMAT_LABELS: Record<ScanFormat, string> = {
  qr_code: "Etiqueta QR",
  ean_13: "Código de barras (EAN-13)",
  ean_8: "Código de barras (EAN-8)",
  upc_a: "Código de barras (UPC-A)",
  itf: "Código de caixa (GTIN-14)",
}

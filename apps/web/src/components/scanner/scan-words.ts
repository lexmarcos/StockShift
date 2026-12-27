import { readUnitLabel } from "@/components/labels/read-unit-label"
import { groupUnitCode } from "@/components/labels/unit-code"
import type { ScanFormat, ScanResult } from "@/lib/barcode-decoder"

/**
 * What to point the camera at, for the codes a screen takes.
 *
 * @example aimHint(["qr_code"]) // "Aponte para a etiqueta QR"
 */
export function aimHint(formats: readonly ScanFormat[]): string {
  if (!formats.includes("qr_code")) return "Aponte para o código de barras"
  if (formats.length === 1) return "Aponte para a etiqueta QR"
  return "Aponte para o código de barras ou a etiqueta QR"
}

/**
 * A read code as it is printed on what she holds: our label without the
 * prefix only the camera sees, in its two groups; anything else as it is.
 *
 * @example readCodeText({ format: "qr_code", value: "SS1:7K3QX9M" }) // "7K3 QX9M"
 */
export function readCodeText({ format, value }: ScanResult): string {
  if (format !== "qr_code") return value
  const label = readUnitLabel(value)
  return label.kind === "unit" ? groupUnitCode(label.code).join(" ") : value
}

import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { InputGroupButton } from "@/components/ui/input-group"
import type { ScanFormat } from "@/lib/barcode-decoder"

import type { RenderScanButton } from "./barcode-list"

/** Manufacturer barcodes only: QR codes are platform labels, not products. */
export const PRODUCT_BARCODE_FORMATS: readonly ScanFormat[] = [
  "ean_13",
  "ean_8",
  "upc_a",
]

type ScanOnceProps = {
  open: boolean
  title: string
  onClose: () => void
  /** The first code read (or typed in "Digitar código"); later reads are ignored. */
  onCode: (code: string) => void
}

/**
 * The camera scanner for one product barcode: takes the first code and
 * leaves the closing to `onCode`'s caller. Two codes in one frame are
 * reported back to back, before the close lands; only the first counts.
 *
 * @example <ScanOnce open={open} title="Ler código de barras" onClose={close} onCode={fill} />
 */
export function ScanOnce({ open, title, onClose, onCode }: ScanOnceProps) {
  const taken = useRef(false)
  useEffect(() => {
    if (open) taken.current = false
  }, [open])
  return (
    <BarcodeScanner
      open={open}
      title={title}
      formats={PRODUCT_BARCODE_FORMATS}
      once
      judge={() => "accepted"}
      onClose={onClose}
      onDetected={({ value }) => {
        if (taken.current) return
        taken.current = true
        onCode(value)
      }}
    />
  )
}

/**
 * One scanner for a whole product form: each barcode field's "Escanear"
 * button points it at that field, and the code read fills it (then the
 * scanner closes). Fills the form's SCANNER SLOT (`RenderScanButton`).
 *
 * @example const { renderScanButton, scanner } = useBarcodeFieldScanner()
 */
export function useBarcodeFieldScanner(): {
  renderScanButton: RenderScanButton
  scanner: ReactNode
} {
  const [target, setTarget] = useState<{ fill: (code: string) => void }>()
  const renderScanButton: RenderScanButton = ({ label, onScan }) => (
    <InputGroupButton
      size="icon-sm"
      aria-label={label}
      onClick={() => setTarget({ fill: onScan })}
    >
      <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden />
    </InputGroupButton>
  )
  const scanner = (
    <ScanOnce
      open={target !== undefined}
      title="Ler código de barras"
      onClose={() => setTarget(undefined)}
      onCode={(code) => {
        target?.fill(code)
        setTarget(undefined)
      }}
    />
  )
  return { renderScanButton, scanner }
}

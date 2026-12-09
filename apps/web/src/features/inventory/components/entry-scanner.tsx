import { useEffect, useRef } from "react"

import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import type { ScanFormat } from "@/lib/barcode-decoder"
import type { VariantRef } from "@/types/api"

import type { CatalogLookup } from "../catalog-lookup"

/** Manufacturer barcodes only: QR codes are our own labels, not products. */
export const PRODUCT_BARCODE_FORMATS: readonly ScanFormat[] = [
  "ean_13",
  "ean_8",
  "upc_a",
]

type EntryScannerProps = {
  open: boolean
  catalog: CatalogLookup
  onClose: () => void
  /** A known product: add it (a repeat counts one more). */
  onVariant: (variant: VariantRef) => void
  /** A code no product has, or a failed lookup: the scanner closes first. */
  onMiss: (miss: { code: string; error?: unknown }) => void
}

/**
 * The entry's scanner: stays open while she scans the order item by item
 * (the scanner reports a code again after it left the view for 2 s, so
 * scanning each item of a box counts the box). Lookups run one at a time,
 * in the order read; a code no product has closes it, so the offer to
 * register the product never opens over the camera.
 *
 * @example <EntryScanner open={open} catalog={catalog} onVariant={add} onMiss={show} onClose={close} />
 */
export function EntryScanner(props: EntryScannerProps) {
  const queue = useRef<Promise<void>>(Promise.resolve())
  const stopped = useRef(false)
  useEffect(() => {
    if (props.open) stopped.current = false
  }, [props.open])
  const lookUp = async (code: string) => {
    if (stopped.current) return
    try {
      const variant = await props.catalog.findBarcode(code)
      if (stopped.current) return
      if (variant) return props.onVariant(variant)
      stopped.current = true
      props.onMiss({ code })
    } catch (error) {
      stopped.current = true
      props.onMiss({ code, error })
    }
  }
  return (
    <BarcodeScanner
      open={props.open}
      title="Escanear produtos"
      formats={PRODUCT_BARCODE_FORMATS}
      onClose={props.onClose}
      onDetected={({ value }) => {
        queue.current = queue.current.then(() => lookUp(value))
      }}
    />
  )
}

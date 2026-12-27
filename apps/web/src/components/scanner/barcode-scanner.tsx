import { lazy, Suspense, useState } from "react"

import { Spinner } from "@/components/ui/spinner"

import type { BarcodeScannerProps } from "./scanner-overlay"

export type { BarcodeScannerProps } from "./scanner-overlay"

// The camera code is its own chunk, fetched the first time a scanner opens:
// screens that only might scan (and the login) don't download it. The
// zxing decoder is a further chunk, only for browsers without a native one.
const ScannerOverlay = lazy(async () => {
  const module = await import("./scanner-overlay")
  return { default: module.ScannerOverlay }
})

/**
 * Camera barcode/QR scanner with manual entry ("Digitar código"). Calls
 * `onDetected` once per code in view (product barcodes only with a valid
 * check digit) and shows what it answers: a code the screen took, or one it
 * refused; the caller decides whether to close.
 *
 * @example
 * <BarcodeScanner open={open} onClose={() => setOpen(false)}
 *   formats={["qr_code", "ean_13", "ean_8", "upc_a"]}
 *   onDetected={({ format, value }) => addItem(value)} /> // "accepted" | "refused", or its promise
 */
export function BarcodeScanner(props: BarcodeScannerProps) {
  const [requested, setRequested] = useState(props.open)
  // Stays mounted after the first open, so closing can animate out.
  if (props.open && !requested) setRequested(true)
  if (!requested) return null
  return (
    <Suspense fallback={props.open ? <ScannerLoading /> : null}>
      <ScannerOverlay {...props} />
    </Suspense>
  )
}

function ScannerLoading() {
  return (
    <output className="fixed inset-0 z-50 flex items-center justify-center bg-background/80">
      <Spinner className="size-6 text-muted-foreground" />
      <span className="sr-only">Abrindo o leitor</span>
    </output>
  )
}

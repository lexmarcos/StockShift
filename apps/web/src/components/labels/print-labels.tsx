import { PrinterIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { lazy, Suspense } from "react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useOverlayTask } from "@/hooks/use-overlay-task"

import type { PrintableLabel } from "./label-design"
import { LABEL_ENGINE, type LabelEngineLoaders } from "./label-engine"
import { browserPdfDelivery, type PdfDelivery } from "./pdf-delivery"
import { BROWSER_ROLL_SERVICES, type RollServices } from "./roll-services"

export type { PrintableLabel } from "./label-design"

// The overlay, the QR encoder and the PDF writer are separate chunks,
// fetched the first time "Imprimir etiquetas" is pressed: screens that only
// might print (and the login) don't download them.
const PrintLabelsOverlay = lazy(async () => {
  const module = await import("./print-labels-overlay")
  return { default: module.PrintLabelsOverlay }
})

export type PrintLabelsProps = {
  /** One label per unit, in the order they print. */
  labels: readonly PrintableLabel[]
  /** PDF name without ".pdf", e.g. "etiquetas-entrada-12". */
  fileName?: string
  /** Browser APIs by default; tests pass fakes. */
  delivery?: PdfDelivery
  engine?: LabelEngineLoaders
  /** Label printer (Bluetooth, images for its app); tests pass fakes. */
  roll?: RollServices
  /** "outline" when another action is the screen's main one. */
  variant?: "default" | "outline"
}

/**
 * "Imprimir etiquetas": opens the label sheet generator (sheet choice,
 * positions already used, copies, preview) and makes a PDF to print, or
 * prints on the Niimbot label printer (images for its app on iPhone).
 *
 * @example
 * <PrintLabels fileName="etiquetas-entrada-12"
 *   labels={units.map((u) => ({ code: u.code, productName: u.product, variantLabel: u.variant, lotCode: u.lot, expiresOn: u.expiresOn }))} />
 */
export function PrintLabels(props: PrintLabelsProps) {
  const { key, task, start, overlay } = useOverlayTask<true>()
  return (
    <>
      <Button
        size="lg"
        variant={props.variant ?? "default"}
        disabled={props.labels.length === 0}
        onClick={() => start(true)}
      >
        <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
        Imprimir etiquetas
      </Button>
      {task && (
        <Suspense fallback={overlay.open ? <OverlayLoading /> : null}>
          <PrintLabelsOverlay
            key={key}
            {...overlay}
            labels={props.labels}
            fileName={props.fileName ?? "etiquetas"}
            delivery={props.delivery ?? browserPdfDelivery}
            engine={props.engine ?? LABEL_ENGINE}
            roll={props.roll ?? BROWSER_ROLL_SERVICES}
          />
        </Suspense>
      )}
    </>
  )
}

function OverlayLoading() {
  return (
    <output className="fixed inset-0 z-50 flex items-center justify-center bg-background/80">
      <Spinner className="size-6 text-muted-foreground" />
      <span className="sr-only">Abrindo as etiquetas</span>
    </output>
  )
}

import { PrinterIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { lazy, Suspense } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useOverlayTask } from "@/hooks/use-overlay-task"

import type { PrintableLabel } from "./label-design"
import { LABEL_ENGINE, type LabelEngineLoaders } from "./label-engine"
import { browserPdfDelivery, type PdfDelivery } from "./pdf-delivery"
import type { RollLabelSetting } from "./roll-label-setting"
import { BROWSER_ROLL_SERVICES, type RollServices } from "./roll-services"

export type { PrintableLabel } from "./label-design"
export type { RollLabelSetting } from "./roll-label-setting"

// The overlay, the QR encoder and the PDF writer are separate chunks,
// fetched the first time "Imprimir etiquetas" is pressed: screens that only
// might print (and the login) don't download them.
const PrintLabelsOverlay = lazy(async () => {
  const module = await import("./print-labels-overlay")
  return { default: module.PrintLabelsOverlay }
})

type LabelServices = {
  /** Browser APIs by default; tests pass fakes. */
  delivery?: PdfDelivery
  engine?: LabelEngineLoaders
  /** Label printer (Bluetooth, images for its app); tests pass fakes. */
  roll?: RollServices
}

export type PrintLabelsProps = LabelServices & {
  /** One label per unit, in the order they print. */
  labels: readonly PrintableLabel[]
  /** The company's units per roll label (`GET /company/settings`). */
  rollSetting: RollLabelSetting
  /** PDF name without ".pdf", e.g. "etiquetas-entrada-12". */
  fileName?: string
  /** "outline" when another action is the screen's main one. */
  variant?: "default" | "outline"
  /** The button's words; "Imprimir etiquetas" by default. */
  label?: string
}

/**
 * The button that opens the label overlay, for screens that run the
 * overlay themselves (`PrintLabelsTask`), e.g. one button per line plus
 * one for everything, sharing one overlay.
 *
 * @example <PrintLabelsButton label="Imprimir 2 etiquetas" aria-label="Imprimir 2 etiquetas de Kaiak" variant="outline" onClick={open} />
 */
export function PrintLabelsButton(props: {
  label?: string
  "aria-label"?: string
  variant?: "default" | "outline"
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Button
      size="lg"
      variant={props.variant ?? "default"}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      onClick={props.onClick}
    >
      <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
      {props.label ?? "Imprimir etiquetas"}
    </Button>
  )
}

/**
 * The label overlay (sheet, copies, preview, PDF or label printer) as an
 * overlay task: the screen owns `open`, so several buttons can share it
 * and never open two (CLAUDE.md "Overlays"). Lazy, like `PrintLabels`.
 *
 * @example {task && <PrintLabelsTask key={key} {...overlay} labels={task.labels} rollSetting={rollSetting} />}
 */
export function PrintLabelsTask(
  props: OverlayTaskProps &
    LabelServices & {
      labels: readonly PrintableLabel[]
      fileName?: string
      /** The company's units per roll label (`GET /company/settings`). */
      rollSetting: RollLabelSetting
    }
) {
  return (
    <Suspense fallback={props.open ? <OverlayLoading /> : null}>
      <PrintLabelsOverlay
        open={props.open}
        onOpenChange={props.onOpenChange}
        onClosed={props.onClosed}
        labels={props.labels}
        fileName={props.fileName ?? "etiquetas"}
        delivery={props.delivery ?? browserPdfDelivery}
        engine={props.engine ?? LABEL_ENGINE}
        roll={props.roll ?? BROWSER_ROLL_SERVICES}
        rollSetting={props.rollSetting}
      />
    </Suspense>
  )
}

/**
 * "Imprimir etiquetas": opens the label sheet generator (sheet choice,
 * positions already used, copies, preview) and makes a PDF to print, or
 * prints on the Niimbot label printer (images for its app on iPhone).
 *
 * @example
 * <PrintLabels fileName="etiquetas-entrada-12" rollSetting={rollSetting}
 *   labels={units.map((u) => ({ code: u.code, productName: u.product, variantLabel: u.variant, lotCode: u.lot, expiresOn: u.expiresOn }))} />
 */
export function PrintLabels(props: PrintLabelsProps) {
  const { key, task, start, overlay } = useOverlayTask<true>()
  const { labels, fileName, variant, label, rollSetting, ...services } = props
  return (
    <>
      <PrintLabelsButton
        label={label}
        variant={variant}
        disabled={labels.length === 0}
        onClick={() => start(true)}
      />
      {task && (
        <PrintLabelsTask
          key={key}
          {...overlay}
          {...services}
          labels={labels}
          fileName={fileName}
          rollSetting={rollSetting}
        />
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

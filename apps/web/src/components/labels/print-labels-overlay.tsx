import { useEffect, useState } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

import type { PrintableLabel } from "./label-design"
import type { LabelEngineLoaders } from "./label-engine"
import { pageCount } from "./label-layouts"
import { LabelOptionsForm } from "./label-options-form"
import type { PdfDelivery } from "./pdf-delivery"
import { PdfReadyActions, PdfReadyNotes, type ReadyPdf } from "./pdf-ready"
import {
  labelCount,
  planSheets,
  type QrEncode,
  type SheetRequest,
} from "./sheet-plan"
import { useLabelOptions, useQrEncoder } from "./use-label-options"

export type PrintLabelsOverlayProps = OverlayTaskProps & {
  labels: readonly PrintableLabel[]
  fileName: string
  delivery: PdfDelivery
  engine: LabelEngineLoaders
}

/**
 * Two steps in one overlay: choose the sheet (with a preview), then get the
 * PDF to a printer. Lazy chunk of `PrintLabels`.
 */
export function PrintLabelsOverlay(props: PrintLabelsOverlayProps) {
  const options = useLabelOptions(props.labels)
  const encoder = useQrEncoder(props.engine)
  const generation = usePdfGeneration(props)
  const { ready } = generation
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={props.onOpenChange}
      onClosed={props.onClosed}
      title="Imprimir etiquetas"
      description={ready ? undefined : "Escolha a folha e confira a prévia."}
      footer={
        ready ? (
          <>
            <PdfReadyActions
              pdf={ready}
              delivery={props.delivery}
              onShareError={generation.setShareError}
            />
            <Button size="lg" variant="ghost" onClick={generation.reset}>
              Alterar opções
            </Button>
          </>
        ) : (
          <GenerateButton
            pending={generation.pending}
            disabled={!options.request || encoder.status !== "ready"}
            onClick={() => {
              if (options.request && encoder.status === "ready")
                void generation.run(options.request, encoder.encode)
            }}
          />
        )
      }
    >
      {ready ? (
        <PdfReadyNotes pdf={ready} shareError={generation.shareError} />
      ) : (
        <>
          <LabelOptionsForm options={options} encoder={encoder} />
          {generation.error && <FieldError>{generation.error}</FieldError>}
        </>
      )}
    </ResponsiveOverlay>
  )
}

function GenerateButton(props: {
  pending: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      size="lg"
      disabled={props.disabled || props.pending}
      aria-busy={props.pending}
      onClick={props.onClick}
    >
      {props.pending && <Spinner data-icon="inline-start" />}
      {props.pending ? "Gerando PDF" : "Gerar PDF"}
    </Button>
  )
}

/** "Gerar PDF": loads the writer, plans every sheet, keeps the file's URL until reset or unmount. */
function usePdfGeneration(
  props: Pick<PrintLabelsOverlayProps, "fileName" | "delivery" | "engine">
) {
  const [ready, setReady] = useState<ReadyPdf | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shareError, setShareError] = useState<string | null>(null)
  const { delivery } = props
  useEffect(() => {
    const url = ready?.url
    return () => {
      if (url) delivery.revokeUrl(url)
    }
  }, [ready, delivery])

  async function run(request: SheetRequest, encode: QrEncode) {
    setPending(true)
    setError(null)
    try {
      const writePdf = await props.engine.loadPdfWriter()
      const file = writePdf(
        planSheets(request, encode),
        `${props.fileName}.pdf`
      )
      const labels = labelCount(request)
      const sheets = pageCount(request.layout, labels, request.skip)
      setReady({
        file,
        url: delivery.createUrl(file),
        labels,
        sheets,
        layout: request.layout,
      })
    } catch (failure) {
      console.warn("label PDF generation failed", failure)
      setError("Não deu para gerar o PDF. Recarregue a página e tente de novo.")
    } finally {
      setPending(false)
    }
  }
  function reset() {
    setReady(null)
    setShareError(null)
  }
  return { ready, pending, error, shareError, setShareError, run, reset }
}

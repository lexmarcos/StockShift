import {
  Download04Icon,
  LinkSquare02Icon,
  Share08Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Button, buttonVariants } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { useCoarsePointer } from "@/hooks/use-device-traits"

import type { LabelLayout } from "./label-layouts"
import type { PdfDelivery } from "./pdf-delivery"

// After "Gerar PDF": the ways to get it printed (see pdf-delivery.ts for
// what each does on iPhone, Android and computers). The actions take any
// PDF (labels, receipts); the notes are the labels'.

/** A generated PDF and the object URL it is open/downloaded from. */
export type PdfFile = { file: File; url: string }

export type ReadyPdf = PdfFile & {
  labels: number
  sheets: number
  layout: LabelLayout
}

/** What to do with the printed sheet, in her words. */
export function PdfReadyNotes({
  pdf,
  shareError,
}: {
  pdf: ReadyPdf
  shareError: string | null
}) {
  return (
    <div className="flex flex-col gap-3 pb-4 text-base">
      <p>
        PDF pronto: {pdf.labels} {pdf.labels === 1 ? "etiqueta" : "etiquetas"}{" "}
        em {pdf.sheets} {pdf.sheets === 1 ? "folha" : "folhas"}.
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
        <li>Imprima em tamanho real (100%), sem “Ajustar à página”.</li>
        {pdf.layout.cutLines ? (
          <li>Recorte nas linhas cinza.</li>
        ) : (
          <li>
            Na primeira vez, imprima numa folha comum e confira contra a luz,
            sobre a folha de etiquetas, se as etiquetas caem no lugar.
          </li>
        )}
        <li>Teste uma etiqueta com o leitor antes de colar todas.</li>
      </ul>
      {shareError && <FieldError>{shareError}</FieldError>}
    </div>
  )
}

/**
 * Phones: share sheet first (iPhone prints from it), download second.
 * Computers: open in the browser's viewer, download second.
 *
 * @example <PdfReadyActions pdf={{ file, url }} delivery={browserPdfDelivery} onShareError={setShareError} />
 */
export function PdfReadyActions(props: {
  pdf: PdfFile
  delivery: PdfDelivery
  onShareError: (message: string | null) => void
}) {
  const coarse = useCoarsePointer()
  const share = coarse && props.delivery.canShare(props.pdf.file)
  return (
    <>
      {share ? (
        <ShareButton {...props} />
      ) : (
        <a
          href={props.pdf.url}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ size: "lg" })}
        >
          <HugeiconsIcon icon={LinkSquare02Icon} data-icon="inline-start" />
          Abrir PDF
        </a>
      )}
      <a
        href={props.pdf.url}
        download={props.pdf.file.name}
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        <HugeiconsIcon icon={Download04Icon} data-icon="inline-start" />
        Baixar PDF
      </a>
    </>
  )
}

function ShareButton(props: {
  pdf: PdfFile
  delivery: PdfDelivery
  onShareError: (message: string | null) => void
}) {
  const [sharing, setSharing] = useState(false)
  async function share() {
    setSharing(true)
    props.onShareError(null)
    try {
      await props.delivery.share(props.pdf.file)
    } catch (error) {
      console.warn("PDF share failed", error)
      props.onShareError(
        "Não deu para compartilhar. Use “Baixar PDF” e abra o arquivo para imprimir."
      )
    } finally {
      setSharing(false)
    }
  }
  return (
    <Button size="lg" disabled={sharing} onClick={() => void share()}>
      <HugeiconsIcon icon={Share08Icon} data-icon="inline-start" />
      Compartilhar ou imprimir
    </Button>
  )
}

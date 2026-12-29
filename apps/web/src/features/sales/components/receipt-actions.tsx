import { Pdf01Icon, WhatsappIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useState } from "react"

import { CopyButton } from "@/components/copy-button"
import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { loadPdfWriter } from "@/components/labels/label-engine"
import type { PdfDelivery } from "@/components/labels/pdf-delivery"
import { PdfReadyActions, type PdfFile } from "@/components/labels/pdf-ready"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { formatMoment } from "@/utils/dates"

import type { LoadReceiptLogo } from "../hooks/use-receipt-logo"
import { formatPhone } from "../utils/phone"
import type { ReceiptDocument } from "../utils/receipt-model"
import { receiptText } from "../utils/receipt-text"
import { receiptWhatsappLink } from "../utils/receipt-whatsapp"

// The receipt's three ways out, in place (never an overlay of their own:
// one host is already an overlay): "Recibo em PDF" (then share/open and
// download, two taps like the labels), "Enviar pelo WhatsApp" and
// "Copiar texto".

type Props = {
  receipt: ReceiptDocument
  /** The customer's stored digits; null when there is no phone (or no customer). */
  phone: string | null
  /** While the customer's phone is still loading, WhatsApp waits for it. */
  phonePending?: boolean
  /** The company's logo for the PDF (`useReceiptLogo`); the message has none. */
  loadLogo: LoadReceiptLogo
}

/**
 * The receipt as a PDF, a WhatsApp message and copyable text.
 *
 * @example <ReceiptActions receipt={saleReceipt(sale, user.company_name)} phone={customer?.phone ?? null} loadLogo={useReceiptLogo()} />
 */
export function ReceiptActions(props: Props) {
  const { pdf, opener } = useDeliveryServices()
  return (
    <div className="flex flex-col gap-4">
      {/* A new receipt (states or balance changed) drops the old PDF. */}
      <ReceiptPdf
        key={JSON.stringify(props.receipt)}
        receipt={props.receipt}
        delivery={pdf}
        loadLogo={props.loadLogo}
      />
      <div className="flex flex-col gap-2">
        <Button
          variant="outline"
          size="lg"
          disabled={props.phonePending}
          onClick={() =>
            opener.open(receiptWhatsappLink(props.receipt, props.phone))
          }
        >
          <HugeiconsIcon icon={WhatsappIcon} data-icon="inline-start" />
          Enviar pelo WhatsApp
        </Button>
        <p className="text-sm text-muted-foreground">
          {props.phone
            ? `Abre a conversa com ${formatPhone(props.phone)}.`
            : "Você escolhe o contato no WhatsApp."}
        </p>
      </div>
      <CopyButton
        text={receiptText(props.receipt)}
        label="Copiar texto"
        copiedLabel="Texto copiado"
      />
    </div>
  )
}

type PdfState =
  | { step: "idle" }
  | { step: "pending" }
  | { step: "failed" }
  | { step: "ready"; pdf: PdfFile; logoMissing: boolean }

/** The logo, or why there is none: a receipt never waits on, nor fails for, an image. */
async function logoOrMissing(loadLogo: LoadReceiptLogo) {
  try {
    return { logo: await loadLogo(), logoMissing: false }
  } catch (failure) {
    console.warn("receipt logo didn't load", failure)
    return { logo: null, logoMissing: true }
  }
}

/** Loads the page builder and the PDF writer (lazy chunks) and writes the file. */
async function writeReceiptPdf(
  receipt: ReceiptDocument,
  loadLogo: LoadReceiptLogo
): Promise<{ file: File; logoMissing: boolean }> {
  const [{ receiptPages }, writePdf, { logo, logoMissing }] = await Promise.all(
    [import("../utils/receipt-pages"), loadPdfWriter(), logoOrMissing(loadLogo)]
  )
  const issuedAt = formatMoment(new Date().toISOString())
  const pages = receiptPages(receipt, issuedAt, logo)
  return { file: writePdf(pages, `${receipt.fileName}.pdf`), logoMissing }
}

/** "Recibo em PDF": keeps the file's URL until a new receipt or unmount. */
function useReceiptPdf(
  receipt: ReceiptDocument,
  delivery: PdfDelivery,
  loadLogo: LoadReceiptLogo
) {
  const [state, setState] = useState<PdfState>({ step: "idle" })
  const url = state.step === "ready" ? state.pdf.url : null
  useEffect(() => {
    return () => {
      if (url) delivery.revokeUrl(url)
    }
  }, [url, delivery])
  async function generate() {
    setState({ step: "pending" })
    try {
      const { file, logoMissing } = await writeReceiptPdf(receipt, loadLogo)
      const pdf = { file, url: delivery.createUrl(file) }
      setState({ step: "ready", pdf, logoMissing })
    } catch (failure) {
      console.warn("receipt PDF generation failed", failure)
      setState({ step: "failed" })
    }
  }
  return { state, generate }
}

function ReceiptPdf(props: {
  receipt: ReceiptDocument
  delivery: PdfDelivery
  loadLogo: LoadReceiptLogo
}) {
  const { state, generate } = useReceiptPdf(
    props.receipt,
    props.delivery,
    props.loadLogo
  )
  const [shareError, setShareError] = useState<string | null>(null)
  if (state.step === "ready")
    return (
      <div className="flex flex-col gap-2">
        <PdfReadyActions
          pdf={state.pdf}
          delivery={props.delivery}
          onShareError={setShareError}
        />
        {state.logoMissing && (
          <p className="text-sm text-muted-foreground">
            A logo da empresa não carregou, e o recibo saiu sem ela. Para tentar
            de novo, recarregue a página.
          </p>
        )}
        {shareError && <FieldError>{shareError}</FieldError>}
      </div>
    )
  const pending = state.step === "pending"
  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="outline"
        size="lg"
        disabled={pending}
        aria-busy={pending}
        onClick={() => void generate()}
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <HugeiconsIcon icon={Pdf01Icon} data-icon="inline-start" />
        )}
        {pending ? "Gerando PDF" : "Recibo em PDF"}
      </Button>
      {state.step === "failed" && (
        <FieldError>
          Não deu para gerar o PDF. Recarregue a página e tente de novo.
        </FieldError>
      )}
    </div>
  )
}

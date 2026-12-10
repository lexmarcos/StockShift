import {
  Copy01Icon,
  Pdf01Icon,
  Tick02Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useState } from "react"

import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { loadPdfWriter } from "@/components/labels/label-engine"
import type { PdfDelivery } from "@/components/labels/pdf-delivery"
import { PdfReadyActions, type PdfFile } from "@/components/labels/pdf-ready"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { copyText } from "@/lib/clipboard"
import { formatMoment } from "@/utils/dates"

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
}

/**
 * The receipt as a PDF, a WhatsApp message and copyable text.
 *
 * @example <ReceiptActions receipt={saleReceipt(sale, user.company_name)} phone={customer?.phone ?? null} />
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
      <CopyReceiptText text={receiptText(props.receipt)} />
    </div>
  )
}

type PdfState =
  | { step: "idle" }
  | { step: "pending" }
  | { step: "failed" }
  | { step: "ready"; pdf: PdfFile }

/** Loads the page builder and the PDF writer (lazy chunks) and writes the file. */
async function writeReceiptPdf(receipt: ReceiptDocument): Promise<File> {
  const [{ receiptPages }, writePdf] = await Promise.all([
    import("../utils/receipt-pages"),
    loadPdfWriter(),
  ])
  const issuedAt = formatMoment(new Date().toISOString())
  return writePdf(receiptPages(receipt, issuedAt), `${receipt.fileName}.pdf`)
}

/** "Recibo em PDF": keeps the file's URL until a new receipt or unmount. */
function useReceiptPdf(receipt: ReceiptDocument, delivery: PdfDelivery) {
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
      const file = await writeReceiptPdf(receipt)
      setState({ step: "ready", pdf: { file, url: delivery.createUrl(file) } })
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
}) {
  const { state, generate } = useReceiptPdf(props.receipt, props.delivery)
  const [shareError, setShareError] = useState<string | null>(null)
  if (state.step === "ready")
    return (
      <div className="flex flex-col gap-2">
        <PdfReadyActions
          pdf={state.pdf}
          delivery={props.delivery}
          onShareError={setShareError}
        />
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

/**
 * "Copiar texto": the whole message. Where the browser can't copy (plain
 * HTTP on a LAN address), the text shows selectable, to copy by hand.
 */
function CopyReceiptText({ text }: { text: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle")
  const onCopy = async () =>
    setCopy((await copyText(text)) ? "copied" : "failed")
  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" size="lg" onClick={() => void onCopy()}>
        <HugeiconsIcon
          icon={copy === "copied" ? Tick02Icon : Copy01Icon}
          data-icon="inline-start"
          aria-hidden
        />
        {copy === "copied" ? "Texto copiado" : "Copiar texto"}
      </Button>
      {copy === "failed" && (
        <>
          <p role="alert" className="text-base text-destructive">
            Não deu para copiar neste navegador. Selecione o texto abaixo e
            copie.
          </p>
          <p className="rounded-2xl border border-dashed px-4 py-3 text-base break-words whitespace-pre-wrap select-all">
            {text}
          </p>
        </>
      )}
    </div>
  )
}

import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"

import { readUnitLabel } from "@/components/labels/read-unit-label"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import type { ReadVerdict } from "@/components/scanner/read-verdict"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { apiErrorMessage } from "@/lib/api-error-message"
import type { ScanFormat, ScanResult } from "@/lib/barcode-decoder"
import { useShowToast } from "@/lib/toasts"

import type { CatalogLookup } from "../catalog-lookup"

/** Our labels and the manufacturer's barcodes. */
const ANY_CODE: readonly ScanFormat[] = ["qr_code", "ean_13", "ean_8", "upc_a"]

/** A label that leads nowhere is refused in sight; a barcode is looked up after. */
function judgeCode({ format, value }: ScanResult): ReadVerdict {
  const leads = format !== "qr_code" || readUnitLabel(value).kind === "unit"
  return leads ? "accepted" : "refused"
}

/**
 * Where a read code leads: our label → its unit; a product barcode → that
 * variant's stock; anything else is said in a toast.
 */
function useOpenCode(catalog: CatalogLookup) {
  const navigate = useNavigate()
  const notify = useShowToast()
  return async ({ format, value }: ScanResult): Promise<void> => {
    if (format !== "qr_code") {
      try {
        const variant = await catalog.findBarcode(value)
        if (variant)
          return void navigate(paths.stock.variant.getHref(variant.id))
        notify({ tone: "info", title: `Nenhum produto com o código ${value}` })
      } catch (error) {
        notify({ tone: "error", title: apiErrorMessage(error) })
      }
      return
    }
    const label = readUnitLabel(value)
    if (label.kind === "unit")
      return void navigate(paths.stock.unit.getHref(label.code))
    notify(
      label.kind === "mistyped"
        ? {
            tone: "warning",
            title: `Código de etiqueta inválido (${label.code}). Leia de novo ou confira o que digitou.`,
          }
        : { tone: "info", title: "Esta etiqueta não é do StockShift" }
    )
  }
}

/**
 * "Ler etiqueta": the camera (or typing) for anything on a shelf — our QR
 * label opens the unit, a product's barcode opens its stock. Takes the
 * first code and closes.
 *
 * @example <ReadLabelButton catalog={catalog} />
 */
export function ReadLabelButton({ catalog }: { catalog: CatalogLookup }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const taken = useRef(false)
  const openCode = useOpenCode(catalog)
  useEffect(() => {
    if (open) taken.current = false
  }, [open])
  const read = async (result: ScanResult) => {
    if (taken.current) return
    taken.current = true
    setOpen(false)
    setBusy(true)
    await openCode(result)
    setBusy(false)
  }
  return (
    <>
      <Button
        variant="outline"
        size="lg"
        disabled={busy}
        aria-busy={busy}
        onClick={() => setOpen(true)}
      >
        {busy ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <HugeiconsIcon
            icon={QrCodeIcon}
            data-icon="inline-start"
            aria-hidden
          />
        )}
        Ler etiqueta
      </Button>
      <BarcodeScanner
        open={open}
        title="Ler etiqueta"
        formats={ANY_CODE}
        once
        judge={judgeCode}
        onClose={() => setOpen(false)}
        onDetected={(result) => void read(result)}
      />
    </>
  )
}

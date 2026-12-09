import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"
import { useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { apiErrorMessage } from "@/lib/api-error-message"
import { useShowToast } from "@/lib/toasts"

import { findBarcode } from "../api/find-barcode"
import { ScanOnce } from "./barcode-scan"

/**
 * What a scanned code opens: its product (archived ones too), or — for a
 * code no product has — a toast offering "Cadastrar produto" with the code
 * filled in (only to those who may create products).
 */
function useOpenScannedCode(canManage: boolean) {
  const navigate = useNavigate()
  const notify = useShowToast()
  return async (code: string): Promise<void> => {
    try {
      const match = await findBarcode(code)
      if (match) {
        void navigate(paths.catalog.product.getHref(match.product.id))
        return
      }
      const title = `Nenhum produto com o código ${code}`
      const register = () =>
        void navigate(paths.catalog.newProduct.getHref(code))
      notify(
        canManage
          ? {
              tone: "info",
              title,
              action: { label: "Cadastrar produto", onAction: register },
            }
          : { tone: "info", title }
      )
    } catch (error) {
      notify({ tone: "error", title: apiErrorMessage(error) })
    }
  }
}

/**
 * "Escanear" next to the product search: reads a barcode with the camera
 * (or typed) and opens the product that has it.
 *
 * @example <ScanToFindButton canManage={canManage} />
 */
export function ScanToFindButton({ canManage }: { canManage: boolean }) {
  const [open, setOpen] = useState(false)
  const [looking, setLooking] = useState(false)
  const openCode = useOpenScannedCode(canManage)
  const find = async (code: string) => {
    setOpen(false)
    setLooking(true)
    await openCode(code)
    setLooking(false)
  }
  return (
    <>
      <Button
        variant="outline"
        size="icon"
        aria-label="Escanear código de barras"
        disabled={looking}
        onClick={() => setOpen(true)}
      >
        {looking ? (
          <Spinner />
        ) : (
          <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden />
        )}
      </Button>
      <ScanOnce
        open={open}
        title="Buscar pelo código de barras"
        onClose={() => setOpen(false)}
        onCode={(code) => void find(code)}
      />
    </>
  )
}

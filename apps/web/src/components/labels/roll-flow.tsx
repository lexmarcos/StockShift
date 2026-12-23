import { useEffect, useState, type ReactNode } from "react"

import {
  NoBluetoothNote,
  RollImageActions,
  RollImagesNote,
} from "./roll-image-actions"
import {
  CUT_HINT,
  RollOptionsNote,
  RollPrintActions,
  RollPrintStatus,
  showsOptions,
} from "./roll-print-panel"
import type { RollServices } from "./roll-services"
import type { QrEncode, SheetRequest } from "./sheet-plan"
import { useRollImages, type RollImages } from "./use-roll-images"
import { useRollPrinting, type RollPrinting } from "./use-roll-printing"

// A roll printer layout in the print overlay: with Web Bluetooth, print on
// the label printer; without it (iPhone), images for the printer's app. A
// printer we refuse to print on gets the images too.

export type RollFlow = {
  bluetooth: boolean
  printing: RollPrinting
  images: RollImages
  shareError: string | null
  setShareError: (message: string | null) => void
  services: RollServices
}

/** @example const flow = useRollFlow(options.request, encode, services, "etiquetas", isRoll) */
export function useRollFlow(
  request: SheetRequest | null,
  encode: QrEncode | null,
  services: RollServices,
  fileName: string,
  active: boolean
): RollFlow {
  const [bluetooth] = useState(services.hasBluetooth)
  const printing = useRollPrinting(request, encode, services)
  const refused = printing.state.step === "refused"
  const images = useRollImages(
    request,
    encode,
    services.textInk,
    fileName,
    active && (!bluetooth || refused)
  )
  const [shareError, setShareError] = useState<string | null>(null)
  useEffect(() => {
    // Warm-up: the tap that connects then finds the printer's chunk cached
    // (a slow download could outlast the tap's permission to open the chooser).
    if (active && bluetooth) void services.loadPrinter().catch(() => undefined)
  }, [active, bluetooth, services])
  return { bluetooth, printing, images, shareError, setShareError, services }
}

/**
 * The overlay's body: the options (`form`) with notes, or a run's status.
 * `cutHint` (two per label) says to cut, right above the print buttons.
 */
export function RollBody({
  flow,
  form,
  cutHint,
}: {
  flow: RollFlow
  form: ReactNode
  cutHint: boolean
}) {
  if (flow.bluetooth && !showsOptions(flow.printing.state)) {
    return (
      <>
        <RollPrintStatus printing={flow.printing} />
        <RollImagesNote images={flow.images} shareError={flow.shareError} />
      </>
    )
  }
  return (
    <div className="flex flex-col gap-3 pb-4">
      {form}
      {cutHint && <p className="text-base font-medium">{CUT_HINT}</p>}
      {flow.bluetooth ? (
        <RollOptionsNote state={flow.printing.state} />
      ) : (
        <>
          <NoBluetoothNote />
          <RollImagesNote images={flow.images} shareError={flow.shareError} />
        </>
      )}
    </div>
  )
}

/** The overlay's footer for a roll layout. */
export function RollFooter({
  flow,
  ready,
}: {
  flow: RollFlow
  ready: boolean
}) {
  const imageActions = (
    <RollImageActions
      images={flow.images}
      delivery={flow.services.images}
      onShareError={flow.setShareError}
    />
  )
  if (!flow.bluetooth) return imageActions
  const printActions = (
    <RollPrintActions printing={flow.printing} ready={ready} />
  )
  if (flow.printing.state.step !== "refused") return printActions
  return (
    <>
      {imageActions}
      {printActions}
    </>
  )
}

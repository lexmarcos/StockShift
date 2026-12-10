import {
  Camera01Icon,
  FlashlightIcon,
  KeyboardIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState, type ReactNode } from "react"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import {
  browserDecoderSources,
  type DecoderSources,
  type ScanFormat,
  type ScanResult,
} from "@/lib/barcode-decoder"

import { browserCamera, type CameraAccess, type CameraProblem } from "./camera"
import { ManualEntry } from "./manual-entry"
import { isProblem, ScannerProblem, ScannerStarting } from "./scanner-status"
import { useBarcodeScanner } from "./use-barcode-scanner"

export const DEFAULT_SCAN_FORMATS: readonly ScanFormat[] = [
  "qr_code",
  "ean_13",
  "ean_8",
  "upc_a",
]

export type BarcodeScannerProps = {
  open: boolean
  /** Once per code in view; manual entry reports here too. */
  onDetected: (result: ScanResult) => void
  onClose: () => void
  formats?: readonly ScanFormat[]
  title?: string
  /**
   * What the screen says about the reads so far, shown under the camera
   * (and under "Digitar código"): a running tally, the last verdict. The
   * scanner covers the screen on phones, and overlays never stack.
   */
  feedback?: ReactNode
  /** Tests pass a fake camera and decoder; the app uses the browser's. */
  camera?: CameraAccess | CameraProblem
  decoderSources?: DecoderSources
  scanIntervalMs?: number
  now?: () => number
  vibrate?: (ms: number) => void
}

const MANUAL_FORM_ID = "barcode-scanner-manual-code"

/**
 * The camera scanner (implementation; screens use the lazy `BarcodeScanner`
 * from `barcode-scanner.tsx`). Full-screen on phones, a dialog on desktop.
 */
export function ScannerOverlay(props: BarcodeScannerProps) {
  const [manual, setManual] = useState(false)
  const formats = props.formats ?? DEFAULT_SCAN_FORMATS
  const [camera] = useState(() => props.camera ?? browserCamera())
  const [sources] = useState(
    () => props.decoderSources ?? browserDecoderSources()
  )
  // Typing a code lets go of the camera; going back reopens it.
  const scanner = useBarcodeScanner({
    active: props.open && !manual,
    formats,
    onDetected: props.onDetected,
    camera,
    decoderSources: sources,
    scanIntervalMs: props.scanIntervalMs,
    now: props.now,
    vibrate: props.vibrate,
  })
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      onClosed={() => setManual(false)}
      title={props.title ?? "Ler código"}
      fullscreen
      footer={
        manual ? (
          <ManualFooter onCamera={() => setManual(false)} />
        ) : (
          <CameraActions onManual={() => setManual(true)} />
        )
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-4">
        {manual ? (
          <ManualEntry
            formId={MANUAL_FORM_ID}
            accepted={formats}
            onEntered={props.onDetected}
          />
        ) : (
          <CameraView scanner={scanner} />
        )}
        {props.feedback}
      </div>
    </ResponsiveOverlay>
  )
}

function ManualFooter({ onCamera }: { onCamera: () => void }) {
  return (
    <>
      <Button type="submit" form={MANUAL_FORM_ID} size="lg">
        Usar código
      </Button>
      <Button variant="outline" size="lg" onClick={onCamera}>
        <HugeiconsIcon icon={Camera01Icon} data-icon="inline-start" />
        Voltar para a câmera
      </Button>
    </>
  )
}

type Scanner = ReturnType<typeof useBarcodeScanner>

function CameraView({ scanner }: { scanner: Scanner }) {
  const problem = isProblem(scanner.status) ? scanner.status : null
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Hidden, not removed, on a problem: "Tentar de novo" reuses it. */}
      <div
        className={
          problem
            ? "hidden"
            : "relative min-h-64 flex-1 overflow-hidden rounded-2xl bg-muted"
        }
      >
        <video
          ref={scanner.videoRef}
          className="absolute inset-0 size-full object-cover"
          autoPlay
          muted
          playsInline
          aria-hidden
        />
        {scanner.status === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center">
            <ScannerStarting />
          </div>
        )}
        {scanner.status === "scanning" && (
          <Viewfinder read={scanner.justRead} />
        )}
        {scanner.status === "scanning" && scanner.torch.available && (
          <TorchToggle torch={scanner.torch} />
        )}
      </div>
      {problem ? (
        <ScannerProblem problem={problem} onRetry={scanner.retry} />
      ) : (
        <p className="text-base text-muted-foreground">
          Aponte para o código de barras ou a etiqueta QR.
        </p>
      )}
      <p aria-live="polite" className="text-base font-medium">
        {scanner.lastResult && `Lido: ${scanner.lastResult.value}`}
      </p>
    </div>
  )
}

type Torch = Scanner["torch"]

// The footer holds only "Digitar código", always in the same place. The
// flashlight sits on the camera image (as in camera apps): in the footer it
// appeared once the camera reported a torch, pushed "Digitar código" up, and
// a thumb aiming at the old spot switched the light on instead.
function CameraActions({ onManual }: { onManual: () => void }) {
  return (
    <Button variant="outline" size="lg" onClick={onManual}>
      <HugeiconsIcon icon={KeyboardIcon} data-icon="inline-start" />
      Digitar código
    </Button>
  )
}

function TorchToggle({ torch }: { torch: Torch }) {
  return (
    <Button
      variant="secondary"
      size="icon-lg"
      aria-label="Lanterna"
      aria-pressed={torch.on}
      onClick={torch.toggle}
      className="absolute top-3 right-3"
    >
      <HugeiconsIcon icon={FlashlightIcon} />
    </Button>
  )
}

// A frame to aim with; it lights up on a read (with the "Lido" text, so
// color is never the only signal).
function Viewfinder({ read }: { read: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
      <div
        data-read={read || undefined}
        className="aspect-[3/2] w-full max-w-80 rounded-2xl border-4 border-primary-foreground/80 transition-colors duration-200 data-read:border-primary motion-reduce:transition-none"
      />
    </div>
  )
}

import {
  Camera01Icon,
  FlashlightIcon,
  KeyboardIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"
import { useRef, useState, type ReactNode } from "react"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import {
  browserDecoderSources,
  type DecoderSources,
  type ScanFormat,
} from "@/lib/barcode-decoder"

import { browserCamera, type CameraAccess, type CameraProblem } from "./camera"
import { ManualEntry } from "./manual-entry"
import { buzz, HapticSwitch } from "./read-haptics"
import type { ReadVerdict } from "./read-verdict"
import { aimHint, readCodeText } from "./scan-words"
import { isProblem, ScannerProblem, ScannerStarting } from "./scanner-status"
import {
  useBarcodeScanner,
  type LastRead,
  type ReadTaker,
} from "./use-barcode-scanner"
import { frameShape, Viewfinder } from "./viewfinder"

export const DEFAULT_SCAN_FORMATS: readonly ScanFormat[] = [
  "qr_code",
  "ean_13",
  "ean_8",
  "upc_a",
]

/**
 * `onDetected`: once per code in view; manual entry reports here too. It
 * answers whether the screen took the code, which the scanner shows (see
 * `ReadTaker` for `once`).
 */
export type BarcodeScannerProps = ReadTaker & {
  open: boolean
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
  vibrate?: (verdict: ReadVerdict) => void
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
  const hapticSwitch = useRef<HTMLLabelElement>(null)
  // Typing a code lets go of the camera; going back reopens it.
  const scanner = useBarcodeScanner({
    active: props.open && !manual,
    formats,
    taker: props,
    camera,
    decoderSources: sources,
    scanIntervalMs: props.scanIntervalMs,
    now: props.now,
    vibrate:
      props.vibrate ?? ((verdict) => buzz(verdict, hapticSwitch.current)),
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
            onEntered={(result) => void props.onDetected(result)}
          />
        ) : (
          <CameraView scanner={scanner} formats={formats} open={props.open} />
        )}
        {props.feedback}
        <HapticSwitch ref={hapticSwitch} />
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

type CameraViewProps = {
  scanner: Scanner
  formats: readonly ScanFormat[]
  open: boolean
}

function CameraView({ scanner, formats, open }: CameraViewProps) {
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
        {/* Not while it closes: the camera is off then, not starting. */}
        {open && scanner.status === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center">
            <ScannerStarting />
          </div>
        )}
        {scanner.status === "scanning" && (
          <Viewfinder
            shape={frameShape(formats)}
            read={scanner.justRead}
            verdict={scanner.verdict}
            readCount={scanner.readCount}
          />
        )}
        {scanner.status === "scanning" && scanner.torch.available && (
          <TorchToggle torch={scanner.torch} />
        )}
      </div>
      {problem && <ScannerProblem problem={problem} onRetry={scanner.retry} />}
      <ReadLine last={scanner.last} hint={problem ? null : aimHint(formats)} />
    </div>
  )
}

/** One line under the camera: where to aim, then the last code read, and if it was refused. */
function ReadLine(props: { last: LastRead | null; hint: string | null }) {
  const refused = props.last?.verdict === "refused"
  return (
    <p
      aria-live="polite"
      className="shrink-0 truncate text-base text-muted-foreground empty:hidden"
    >
      {props.last ? (
        <span
          className={cn(
            "font-medium tabular-nums",
            refused ? "text-destructive" : "text-foreground"
          )}
        >
          {`${refused ? "Recusado" : "Lido"}: ${readCodeText(props.last.result)}`}
        </span>
      ) : (
        props.hint
      )}
    </p>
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

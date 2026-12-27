import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import type { ScanFormat } from "@/lib/barcode-decoder"

/** The outline to aim with: bars are wide, our QR label is square. */
export type FrameShape = "wide" | "square"

/**
 * The frame for what a screen reads. One that takes both gets the square:
 * either kind fits in it.
 *
 * @example frameShape(["qr_code"]) // "square"
 * @example frameShape(["ean_13", "upc_a"]) // "wide"
 */
export function frameShape(formats: readonly ScanFormat[]): FrameShape {
  return formats.includes("qr_code") ? "square" : "wide"
}

// As wide as the camera picture allows, and never taller than it (a short
// phone, a dialog): the width follows both sides of the space around it.
const FRAME_SIZE: Record<FrameShape, string> = {
  wide: "aspect-[2/1] w-[min(20rem,100cqw,200cqh)]",
  square: "aspect-square w-[min(15rem,100cqw,100cqh)]",
}

const CORNERS = [
  "top-0 left-0 rounded-tl-2xl border-t-4 border-l-4",
  "top-0 right-0 rounded-tr-2xl border-t-4 border-r-4",
  "bottom-0 left-0 rounded-bl-2xl border-b-4 border-l-4",
  "right-0 bottom-0 rounded-br-2xl border-r-4 border-b-4",
]

type ViewfinderProps = {
  shape: FrameShape
  /** True for a moment after each read. */
  read: boolean
  /** Goes up on every read, so two in a row blink twice. */
  readCount: number
}

/**
 * Four corners over the camera, dark outside them. On a read the corners
 * close in, the picture blinks and a check mark shows; the "Lido" text below
 * says it in words. With reduced motion only the check mark appears.
 *
 * @example <Viewfinder shape="square" read={scanner.justRead} readCount={scanner.readCount} />
 */
export function Viewfinder({ shape, read, readCount }: ViewfinderProps) {
  return (
    <div className="[container-type:size] pointer-events-none absolute inset-0 flex items-center justify-center p-8">
      <div
        data-slot="viewfinder"
        data-shape={shape}
        data-read={read || undefined}
        className={cn(
          "group/finder relative rounded-2xl shadow-[0_0_0_100vmax_rgb(0_0_0/0.45)] transition-transform duration-200 ease-fluid motion-safe:data-read:scale-95",
          FRAME_SIZE[shape]
        )}
      >
        {CORNERS.map((corner) => (
          <span
            key={corner}
            className={cn("absolute size-8 border-primary-foreground", corner)}
          />
        ))}
        {readCount > 0 && <Blink key={readCount} />}
        <ReadMark />
      </div>
    </div>
  )
}

function Blink() {
  return (
    <span className="absolute inset-0 animate-out rounded-2xl bg-primary-foreground opacity-50 duration-300 ease-fluid fade-out-0 fill-mode-forwards motion-reduce:hidden" />
  )
}

function ReadMark() {
  return (
    <span className="absolute inset-0 m-auto flex size-16 scale-75 items-center justify-center rounded-full bg-primary text-primary-foreground opacity-0 ring-4 ring-primary-foreground transition-[scale,opacity] duration-200 ease-fluid group-data-read/finder:scale-100 group-data-read/finder:opacity-100 motion-reduce:transition-none">
      <HugeiconsIcon
        icon={Tick02Icon}
        className="size-8"
        strokeWidth={2.5}
        aria-hidden
      />
    </span>
  )
}

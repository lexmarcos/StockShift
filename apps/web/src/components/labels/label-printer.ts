import type { LabelLayout } from "./label-layouts"
import { rollGeometry, rollOf, type LabelBitmap } from "./roll-raster"

// The project's interface to a Bluetooth label printer (CLAUDE.md
// "Dependencies"): niimbluelib behind `niimbot-printer.ts`, loaded only when
// she taps print; `FakeLabelPrinter` in tests. One label per print job, so
// after any failure we know exactly which labels came out before it.

/** What the printer said about itself on connect; null = it didn't say. */
export type PrinterIdentity = {
  /** Bluetooth name, e.g. "D110_M-H926023169". */
  deviceName: string | null
  /** niimbluelib's model, e.g. "D110_M". */
  model: string | null
  modelId: number | null
  firmware: string | null
  hardware: string | null
  protocolVersion: number | null
  dpi: number | null
  /** Dots across the print head. */
  headDots: number | null
  printDirection: "left" | "top" | null
  /** niimbluelib's print task; null when we won't guess one. */
  task: string | null
}

/** Why a connection or a print stopped, without the library's words. */
export type PrinterFailure =
  | { kind: "cancelled" }
  | { kind: "bluetooth-off" }
  | { kind: "denied" }
  /** The tap's permission ran out before the chooser opened (slow chunk). */
  | { kind: "tap-again" }
  | { kind: "connect" }
  | { kind: "disconnected" }
  | { kind: "timeout" }
  /** niimbluelib's PrinterErrorCode (paper out, cover open…). */
  | { kind: "printer"; code: number }
  | { kind: "unknown"; detail: string }

/** Thrown by `LabelPrinter` methods. */
export class PrinterError extends Error {
  readonly failure: PrinterFailure

  constructor(failure: PrinterFailure, options?: { cause?: unknown }) {
    super(`label printer failed: ${JSON.stringify(failure)}`, options)
    this.name = "PrinterError"
    this.failure = failure
  }
}

export interface LabelPrinter {
  /** Opens the browser's chooser: call from a tap. */
  connect(): Promise<PrinterIdentity>
  isConnected(): boolean
  /** Prints one label and waits until the printer says it is done. */
  printLabel(bitmap: LabelBitmap): Promise<void>
  disconnect(): Promise<void>
}

/** Fetches the printer's chunk and makes a printer (one per connection). */
export type LoadLabelPrinter = () => Promise<() => LabelPrinter>

/**
 * @example failureOf(new PrinterError({ kind: "timeout" })) // { kind: "timeout" }
 */
export function failureOf(error: unknown): PrinterFailure {
  if (error instanceof PrinterError) return error.failure
  return { kind: "unknown", detail: String(error) }
}

/** Why the app refuses to print on a printer it connected to. */
export type PrinterRefusal = "unknown-task" | "dpi" | "direction" | "head"

/**
 * What doesn't match between the printer and the layout's bitmaps, checked
 * before the first label: never a guessed print task, never a bitmap drawn
 * for another resolution or wider than the head.
 *
 * @example printerRefusal(identity, LABEL_LAYOUTS["niimbot-d110-12x40"]) // null
 */
export function printerRefusal(
  identity: PrinterIdentity,
  layout: LabelLayout
): PrinterRefusal | null {
  const roll = rollOf(layout)
  if (identity.task === null) return "unknown-task"
  if (identity.dpi !== null && identity.dpi !== roll.dpi) return "dpi"
  if (
    identity.printDirection !== null &&
    identity.printDirection !== roll.printDirection
  )
    return "direction"
  const across = rollGeometry(layout, roll.dpi).height
  if (identity.headDots !== null && identity.headDots < across) return "head"
  return null
}

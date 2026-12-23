import { useEffect, useRef, useState } from "react"

import { calibrationBitmap } from "./calibration-label"
import type { PrintableLabel } from "./label-design"
import {
  failureOf,
  printerRefusal,
  type LabelPrinter,
  type PrinterFailure,
  type PrinterIdentity,
  type PrinterRefusal,
} from "./label-printer"
import { rollLabelRenderer } from "./roll-labels"
import { rollOf, type LabelBitmap } from "./roll-raster"
import { printRun } from "./roll-run"
import type { RollServices } from "./roll-services"
import { withCopies, type QrEncode, type SheetRequest } from "./sheet-plan"

// "Imprimir na etiquetadora": connect from her tap, refuse a printer we
// can't print on safely, print each label as its own job with progress,
// and after a failure stop where it happened so she resumes from there.
// The connection stays open between runs and closes with the overlay.

/** A run's place: `done` labels came out of `total`. */
export type RunProgress = { done: number; total: number }

export type RollPrintState =
  | { step: "ready" }
  | { step: "connecting" }
  | { step: "unconnected"; failure: PrinterFailure }
  | { step: "refused"; identity: PrinterIdentity; refusal: PrinterRefusal }
  | ({ step: "printing"; identity: PrinterIdentity } & RunProgress)
  | ({
      step: "stopped"
      identity: PrinterIdentity
      failure: PrinterFailure
    } & RunProgress)
  | ({ step: "finished"; identity: PrinterIdentity } & RunProgress)
  | { step: "testing"; identity: PrinterIdentity }
  | { step: "tested"; identity: PrinterIdentity }
  | { step: "test-failed"; identity: PrinterIdentity; failure: PrinterFailure }

type Connection = { printer: LabelPrinter; identity: PrinterIdentity }

type Run = { labels: PrintableLabel[]; render: (index: number) => LabelBitmap }

export type RollPrinting = {
  state: RollPrintState
  busy: boolean
  /** The label a stopped run goes on with (0-based), for "a próxima é a 5ª". */
  labelAt: (index: number) => PrintableLabel | undefined
  printAll: () => void
  resume: (from: number) => void
  printTest: () => void
  /** Back to the options; the connection stays. */
  reset: () => void
}

function labelOf(
  labels: readonly PrintableLabel[],
  index: number
): PrintableLabel {
  const label = labels[index]
  if (!label) throw new Error(`no label ${index} in a run of ${labels.length}`)
  return label
}

type Purpose = "labels" | "test"

/** The open connection if it still is, else a new one (the chooser opens). */
async function openConnection(
  current: Connection | null,
  services: RollServices,
  onConnecting: () => void
): Promise<Connection> {
  if (current?.printer.isConnected()) return current
  onConnecting()
  const create = await services.loadPrinter()
  const printer = create()
  return { printer, identity: await printer.connect() }
}

/**
 * Why not to print here. A test label only needs a print task: it is how
 * a wrong dpi, direction or head width shows on paper.
 */
function refusalFor(
  identity: PrinterIdentity,
  request: SheetRequest,
  purpose: Purpose
): PrinterRefusal | null {
  const refusal = printerRefusal(identity, request.layout)
  return purpose === "test" && refusal !== "unknown-task" ? null : refusal
}

/** Closing the chooser is no error: she's back where she tapped. */
function afterConnectFailure(
  error: unknown,
  before: RollPrintState
): RollPrintState {
  const failure = failureOf(error)
  if (failure.kind === "unknown")
    console.warn("label printer connection failed", error)
  return failure.kind === "cancelled"
    ? before
    : { step: "unconnected", failure }
}

const BUSY = new Set<RollPrintState["step"]>([
  "connecting",
  "printing",
  "testing",
])

/** @example const printing = useRollPrinting(options.request, encoder.encode, services) */
export function useRollPrinting(
  request: SheetRequest | null,
  encode: QrEncode | null,
  services: RollServices
): RollPrinting {
  const [state, setState] = useState<RollPrintState>({ step: "ready" })
  const connection = useRef<Connection | null>(null)
  const run = useRef<Run | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      void connection.current?.printer.disconnect()
      connection.current = null
    }
  }, [])

  function update(next: RollPrintState) {
    if (mounted.current) setState(next)
  }

  /** The open connection, or a new one from this tap; null when there is none to print on. */
  async function connect(
    before: RollPrintState,
    purpose: Purpose
  ): Promise<Connection | null> {
    try {
      const open = await openConnection(connection.current, services, () =>
        update({ step: "connecting" })
      )
      if (!mounted.current) {
        // The overlay closed while the chooser was open: let the printer go
        // (a kept link would block the Niimbot app).
        void open.printer.disconnect()
        return null
      }
      connection.current = open
      const refusal = request && refusalFor(open.identity, request, purpose)
      if (!refusal) return open
      if (refusal === "unknown-task") {
        // Nothing can print on it: free it for the Niimbot app.
        connection.current = null
        void open.printer.disconnect()
      }
      update({ step: "refused", identity: open.identity, refusal })
    } catch (error) {
      update(afterConnectFailure(error, before))
    }
    return null
  }

  async function runFrom(from: number, current: Run) {
    const open = await connect(state, "labels")
    if (!open) return
    const { identity, printer } = open
    const total = current.labels.length
    update({ step: "printing", identity, done: from, total })
    const outcome = await printRun({
      printer,
      total,
      from,
      render: current.render,
      onPrinted: (done) => update({ step: "printing", identity, done, total }),
      stillWanted: () => mounted.current,
    })
    if (outcome.status === "finished") {
      update({ step: "finished", identity, done: total, total })
      return
    }
    if (outcome.failure.kind === "unknown")
      console.warn("label printing stopped", outcome.failure)
    update({
      step: "stopped",
      identity,
      failure: outcome.failure,
      done: outcome.next,
      total,
    })
  }

  function printAll() {
    if (!request || !encode) return
    const labels = withCopies(request.labels, request.copies)
    const render = rollLabelRenderer(
      request.layout,
      rollOf(request.layout).dpi,
      encode,
      services.textInk
    )
    const current: Run = {
      labels,
      render: (index) => render(labelOf(labels, index)),
    }
    run.current = current
    void runFrom(0, current)
  }

  function resume(from: number) {
    if (run.current) void runFrom(from, run.current)
  }

  async function test() {
    if (!request) return
    const open = await connect(state, "test")
    if (!open) return
    const { identity, printer } = open
    update({ step: "testing", identity })
    try {
      const bitmap = calibrationBitmap(
        request.layout,
        identity,
        services.textInk
      )
      await printer.printLabel(bitmap)
      update({ step: "tested", identity })
    } catch (error) {
      update({ step: "test-failed", identity, failure: failureOf(error) })
    }
  }

  return {
    state,
    busy: BUSY.has(state.step),
    labelAt: (index) => run.current?.labels[index],
    printAll,
    resume,
    printTest: () => void test(),
    reset: () => update({ step: "ready" }),
  }
}

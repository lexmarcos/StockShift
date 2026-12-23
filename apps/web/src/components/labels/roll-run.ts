import {
  failureOf,
  type LabelPrinter,
  type PrinterFailure,
} from "./label-printer"
import type { LabelBitmap } from "./roll-raster"

// A run of unique labels, one print job each, from `from` to the end. Stops
// at the first failure and says where: the labels before `next` came out;
// `next` may or may not have (a failure after its data was sent), so she
// decides whether to print it again.

export type RunOutcome =
  | { status: "finished" }
  | { status: "stopped"; next: number; failure: PrinterFailure }

/**
 * Prints labels `from`..`total - 1`, drawing each just before it goes.
 * `onPrinted(done)` follows every label the printer finished; `stillWanted`
 * is asked before each one (the overlay closed: stop quietly).
 *
 * @example await printRun({ printer, total: 12, from: 0, render: (i) => bitmaps[i], onPrinted: setDone })
 */
export async function printRun(run: {
  printer: LabelPrinter
  total: number
  from: number
  render: (index: number) => LabelBitmap
  onPrinted: (done: number) => void
  stillWanted?: () => boolean
}): Promise<RunOutcome> {
  for (let index = run.from; index < run.total; index += 1) {
    if (run.stillWanted && !run.stillWanted()) {
      return { status: "stopped", next: index, failure: { kind: "cancelled" } }
    }
    try {
      await run.printer.printLabel(run.render(index))
    } catch (error) {
      return { status: "stopped", next: index, failure: failureOf(error) }
    }
    run.onPrinted(index + 1)
  }
  return { status: "finished" }
}

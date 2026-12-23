import { canvasTextInk } from "./canvas-text-ink"
import { browserImageDelivery, type ImageDelivery } from "./image-delivery"
import type { LoadLabelPrinter } from "./label-printer"
import type { TextInk } from "./roll-raster"

// What a roll printer layout needs from the browser, injectable so tests
// run with a fake printer, box text and a fake share sheet.

export type RollServices = {
  /** Web Bluetooth is there (Android Chrome, desktop Chrome, Bluefy on iPhone). */
  hasBluetooth: () => boolean
  loadPrinter: LoadLabelPrinter
  textInk: TextInk
  images: ImageDelivery
}

type BluetoothNavigator = Navigator & {
  bluetooth?: { requestDevice?: unknown }
}

/** Feature detection only: the browser's name says nothing about Bluefy. */
export function browserHasBluetooth(): boolean {
  const { bluetooth } = navigator as BluetoothNavigator
  return typeof bluetooth?.requestDevice === "function"
}

/** niimbluelib's chunk, fetched on the first tap (or warmed up when likely). */
export const loadNiimbotPrinter: LoadLabelPrinter = async () => {
  const { createNiimbotPrinter } = await import("./niimbot-printer")
  return createNiimbotPrinter
}

export const BROWSER_ROLL_SERVICES: RollServices = {
  hasBluetooth: browserHasBluetooth,
  loadPrinter: loadNiimbotPrinter,
  textInk: canvasTextInk,
  images: browserImageDelivery,
}
